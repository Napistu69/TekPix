//! TekPix desktop shell: the command bridge between the window and tekpix-core, settings,
//! files from the command line, the frameless window, and the only door to the browser
//! (open_external, which accepts nothing but TekPix's own GitHub page and overseer.ae).
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine;
use image::RgbaImage;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tekpix_core::decode::{self, MetaSummary};
use tekpix_core::export::{self, ExportOptions};
use tekpix_core::files::atomic_write;
use tekpix_core::ops::{self, Pipeline};
use tekpix_core::project::{self, Project};
use tekpix_core::redact::{self, Region};
use tekpix_core::settings::{self, Settings};
use tekpix_core::{cli, looks};

type CmdResult<T> = Result<T, String>;

pub const TAURI_CONF: &str = include_str!("../tauri.conf.json");
pub const CAPABILITIES: &str = include_str!("../capabilities/default.json");
pub const LINKED_CRATES: &str = include_str!(concat!(env!("OUT_DIR"), "/linked-crates.txt"));
pub const LINKS: [&str; 3] = ["https://github.com/Napistu69/TekPix", "https://github.com/Napistu69/TekPix/releases", "https://overseer.ae"];

/// The headless self-test behind "TekPix --diagnose".
pub fn diagnose() -> tekpix_core::diagnose::Report {
    tekpix_core::diagnose::run(LINKED_CRATES, TAURI_CONF, CAPABILITIES)
}

/// A picture opened this session. The original pixels stay here, untouched; every edit is
/// re-applied from them.
pub struct Source {
    pub name: String,
    pub image: Arc<RgbaImage>,
    pub meta: MetaSummary,
    pub format: String,
}

pub struct AppState {
    pub sources: Mutex<HashMap<String, Source>>,
    pub next_id: AtomicU32,
    pub settings: Mutex<Settings>,
    pub data_dir: PathBuf,
    pub startup: Mutex<Vec<PathBuf>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf, settings: Settings, startup: Vec<PathBuf>) -> AppState {
        AppState { sources: Mutex::new(HashMap::new()), next_id: AtomicU32::new(1), settings: Mutex::new(settings), data_dir, startup: Mutex::new(startup) }
    }
    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }
    fn add_source(&self, name: &str, d: decode::Decoded) -> CmdResult<OpenedImage> {
        let id = format!("s{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let out = OpenedImage { id: id.clone(), name: name.into(), width: d.image.width(), height: d.image.height(), format: d.format.into(), meta: d.meta.clone(), path: None };
        let src = Source { name: name.into(), image: Arc::new(d.image), meta: d.meta, format: d.format.into() };
        self.sources.lock().map_err(|_| busy())?.insert(id, src);
        Ok(out)
    }
    fn source(&self, id: &str) -> CmdResult<Arc<RgbaImage>> {
        self.sources.lock().map_err(|_| busy())?.get(id).map(|s| s.image.clone()).ok_or_else(|| "That picture is no longer open. Please open it again.".to_string())
    }
}

fn busy() -> String {
    "TekPix hit an internal error; please restart it.".into()
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OpenedImage {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub meta: MetaSummary,
    pub path: Option<String>,
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Picture".into())
}

fn remember(st: &AppState, path: &Path) {
    if let Ok(mut s) = st.settings.lock() {
        if !s.remember_recent {
            return;
        }
        let p = path.display().to_string();
        s.recent.retain(|r| r != &p);
        s.recent.insert(0, p);
        s.recent.truncate(12);
        let _ = s.save(&st.settings_path());
    }
}

pub fn open_path(st: &AppState, path: &Path) -> CmdResult<OpenedImage> {
    let d = decode::decode_path(path)?;
    let mut o = st.add_source(&file_name(path), d)?;
    o.path = Some(path.display().to_string());
    remember(st, path);
    Ok(o)
}

#[tauri::command(async)]
fn open_image(st: State<AppState>, path: String) -> CmdResult<OpenedImage> {
    open_path(&st, Path::new(&path))
}

/// Options for raw-pixel commands travel in the "x-tekpix" header as base64 JSON (so file
/// names in any language survive), the pixels in the request body.
fn header_json<T: for<'de> Deserialize<'de>>(req: &Request<'_>) -> CmdResult<T> {
    let h = req.headers().get("x-tekpix").ok_or("Missing options.")?.to_str().map_err(|_| "Bad options.")?;
    let raw = base64::engine::general_purpose::STANDARD.decode(h).map_err(|_| "Bad options.")?;
    serde_json::from_slice(&raw).map_err(|e| format!("Bad options: {e}"))
}

fn body(req: &Request<'_>) -> CmdResult<Vec<u8>> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        _ => Err("Expected picture data.".into()),
    }
}

#[derive(Deserialize)]
struct NamedBytes {
    name: String,
}

/// A picture pasted from the clipboard or dropped from a browser (bytes, not a path).
#[tauri::command(async)]
fn open_image_bytes(st: State<AppState>, request: Request<'_>) -> CmdResult<OpenedImage> {
    let meta: NamedBytes = header_json(&request)?;
    let bytes = body(&request)?;
    let d = decode::decode(&bytes)?;
    st.add_source(&meta.name.chars().take(80).collect::<String>(), d)
}

/// A photo with its pipeline applied, as raw RGBA (8-byte size header + pixels).
#[tauri::command(async)]
fn render_image(st: State<AppState>, source: String, pipeline: Pipeline, width: Option<u32>, height: Option<u32>, max_side: Option<u32>) -> CmdResult<Response> {
    let img = st.source(&source)?;
    let size = match (width, height) { (Some(w), Some(h)) => Some((w, h)), _ => None };
    let out = ops::render(&img, &pipeline.normalized(), size, max_side);
    Ok(Response::new(tekpix_core::pack_rgba(&out)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookPreview {
    pub id: String,
    pub name: String,
    pub blurb: String,
    pub png: String,
}

fn data_url_png(img: &RgbaImage) -> CmdResult<String> {
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(img.as_raw(), img.width(), img.height(), image::ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(out)))
}

use image::ImageEncoder;

/// Small previews of every look on the user's own photo (with its current edits).
#[tauri::command(async)]
fn look_previews(st: State<AppState>, source: String, pipeline: Pipeline, size: u32) -> CmdResult<Vec<LookPreview>> {
    let img = st.source(&source)?;
    let mut base = pipeline.normalized();
    base.look = None;
    let thumb = ops::render(&img, &base, None, Some(size.clamp(32, 256)));
    looks::LOOKS.iter().map(|l| {
        let mut t = thumb.clone();
        looks::apply(&mut t, l, 1.0);
        Ok(LookPreview { id: l.id.into(), name: l.name.into(), blurb: l.blurb.into(), png: data_url_png(&t)? })
    }).collect()
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct FrameOptions {
    regions: Vec<Region>,
    options: ExportOptions,
    path: Option<String>,
    max_side: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub size: usize,
    pub quality: u8,
    pub fits: bool,
    pub message: String,
    pub path: Option<String>,
    pub preview: Option<String>,
}

/// The final picture: the window's render plus redaction burned in.
fn final_frame(req: &Request<'_>) -> CmdResult<(RgbaImage, FrameOptions)> {
    let opts: FrameOptions = header_json(req)?;
    let mut img = tekpix_core::unpack_rgba(&body(req)?)?;
    redact::apply_regions(&mut img, &opts.regions);
    Ok((img, opts))
}

fn result(e: export::Encoded, path: Option<String>, preview: Option<String>) -> ExportResult {
    ExportResult { size: e.size, quality: e.quality, fits: e.fits, message: e.message, path, preview }
}

/// Encode and write the file. Built from pixels, so no metadata of any kind is written.
#[tauri::command(async)]
fn export_image(st: State<AppState>, request: Request<'_>) -> CmdResult<ExportResult> {
    let (img, o) = final_frame(&request)?;
    let path = o.path.clone().ok_or("Choose where to save first.")?;
    let e = export::export(&img, &o.options)?;
    atomic_write(Path::new(&path), &e.bytes)?;
    remember(&st, Path::new(&path));
    Ok(result(e, Some(path), None))
}

/// How big the export would be (nothing is written).
#[tauri::command(async)]
fn estimate_export(request: Request<'_>) -> CmdResult<ExportResult> {
    let (img, o) = final_frame(&request)?;
    let mut opts = o.options.clone();
    if opts.format == export::Format::Avif {
        opts.avif_speed = opts.avif_speed.max(8);
    }
    Ok(result(export::export(&img, &opts)?, None, None))
}

/// The exact final picture (redaction burned in), small, for the export window.
#[tauri::command(async)]
fn preview_export(request: Request<'_>) -> CmdResult<ExportResult> {
    let (img, o) = final_frame(&request)?;
    let (w, h) = ops::fit_within(img.width(), img.height(), o.max_side.unwrap_or(640).clamp(64, 1600));
    let small = ops::resize(&img, w, h);
    Ok(ExportResult { size: 0, quality: 0, fits: true, message: String::new(), path: None, preview: Some(data_url_png(&small)?) })
}

/// The final picture (redaction burned in) as a PNG for the clipboard. The window puts it on the
/// clipboard itself (web Clipboard API), so no clipboard plugin or extra licence is needed.
#[tauri::command(async)]
fn copy_image(request: Request<'_>) -> CmdResult<ExportResult> {
    let (img, _) = final_frame(&request)?;
    let (w, h) = img.dimensions();
    let png = data_url_png(&img)?;
    Ok(ExportResult { size: png.len() * 3 / 4, quality: 100, fits: true, message: format!("Copied {w} x {h} picture."), path: None, preview: Some(png) })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedProject {
    pub project: Project,
    pub images: Vec<OpenedImage>,
    pub path: String,
}

/// Save a project. The window sends the scene; the pictures are added here from the
/// originals in memory (as metadata-free PNG).
pub fn save_project_to(st: &AppState, path: &Path, mut p: Project) -> CmdResult<String> {
    p.format = project::FORMAT.into();
    p.version = project::FORMAT_VERSION;
    p.app_version = tekpix_core::VERSION.into();
    p.note = project::NOTE.into();
    let sources = st.sources.lock().map_err(|_| busy())?;
    let mut list = vec![];
    for img in &p.images {
        if list.iter().any(|s: &project::SourceImage| s.id == img.source) {
            continue;
        }
        let s = sources.get(&img.source).ok_or("A picture in this project is no longer open.")?;
        list.push(project::encode_source(&img.source, &s.name, &s.image)?);
    }
    drop(sources);
    p.sources = list;
    project::save(path, &p)?;
    remember(st, path);
    Ok(path.display().to_string())
}

pub fn open_project_from(st: &AppState, path: &Path) -> CmdResult<LoadedProject> {
    let mut p = project::load(path)?;
    let mut map = HashMap::new();
    let mut images = vec![];
    for s in &p.sources {
        let img = project::decode_source(s)?;
        let opened = st.add_source(&s.name, decode::Decoded { image: img, format: "PNG", meta: MetaSummary::default() })?;
        map.insert(s.id.clone(), opened.id.clone());
        images.push(opened);
    }
    for i in &mut p.images {
        if let Some(n) = map.get(&i.source) {
            i.source = n.clone();
        }
    }
    for s in &mut p.sources {
        s.png.clear();
        if let Some(n) = map.get(&s.id) {
            s.id = n.clone();
        }
    }
    remember(st, path);
    Ok(LoadedProject { project: p, images, path: path.display().to_string() })
}

#[tauri::command(async)]
fn save_project(st: State<AppState>, path: String, project: Project) -> CmdResult<String> {
    save_project_to(&st, Path::new(&path), project)
}

#[tauri::command(async)]
fn open_project(st: State<AppState>, path: String) -> CmdResult<LoadedProject> {
    open_project_from(&st, Path::new(&path))
}

/// Drop pictures no longer on the canvas, to free memory.
#[tauri::command]
fn release_sources(st: State<AppState>, keep: Vec<String>) -> CmdResult<usize> {
    let mut s = st.sources.lock().map_err(|_| busy())?;
    s.retain(|k, _| keep.contains(k));
    Ok(s.len())
}

/// Open TekPix's GitHub page or overseer.ae in the browser. Nothing else passes.
pub fn check_link(url: &str) -> CmdResult<&'static str> {
    LINKS.iter().find(|l| **l == url).copied().ok_or_else(|| "TekPix only opens its own GitHub page and overseer.ae.".to_string())
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> CmdResult<()> {
    let u = check_link(&url)?;
    app.opener().open_url(u, None::<&str>).map_err(|e| format!("Could not open the link: {e}"))
}

#[tauri::command]
fn get_settings(st: State<AppState>) -> CmdResult<Settings> {
    Ok(st.settings.lock().map_err(|_| busy())?.clone())
}

#[tauri::command]
fn set_settings(st: State<AppState>, settings: Settings) -> CmdResult<Settings> {
    let s = settings.normalized();
    s.save(&st.settings_path())?;
    *st.settings.lock().map_err(|_| busy())? = s.clone();
    Ok(s)
}

#[tauri::command]
fn clear_local_data(st: State<AppState>) -> CmdResult<Settings> {
    settings::clear_all(&st.data_dir)?;
    let s = Settings::default();
    *st.settings.lock().map_err(|_| busy())? = s.clone();
    Ok(s)
}

#[tauri::command]
fn startup_files(st: State<AppState>) -> CmdResult<Vec<String>> {
    Ok(std::mem::take(&mut *st.startup.lock().map_err(|_| busy())?).into_iter().map(|p| p.display().to_string()).collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub looks: Vec<(String, String)>,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo { version: tekpix_core::VERSION.into(), os: std::env::consts::OS.into(), looks: looks::LOOKS.iter().map(|l| (l.id.to_string(), l.name.to_string())).collect() }
}

/// Windows 11 paints a 1px border round frameless windows in the system accent colour.
/// DWMWA_COLOR_NONE switches it off entirely. Windows 10 ignores the call; there
/// "shadow": false already removes the accent border.
#[cfg(target_os = "windows")]
fn remove_accent_border(win: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE};
    if let Ok(h) = win.hwnd() {
        let none: u32 = DWMWA_COLOR_NONE;
        unsafe {
            DwmSetWindowAttribute(h.0 as _, DWMWA_BORDER_COLOR as _, &none as *const u32 as _, std::mem::size_of::<u32>() as u32);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn remove_accent_border(_win: &tauri::WebviewWindow) {}

fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn run() {
    let cwd = std::env::current_dir().unwrap_or_default();
    let startup = cli::parse_open_args(&std::env::args().collect::<Vec<_>>(), &cwd);
    tauri::Builder::default()
        // A second launch (double-click another picture) hands its files to this window.
        .plugin(tauri_plugin_single_instance::init(|app: &AppHandle, args, cwd| {
            let files: Vec<String> = cli::parse_open_args(&args, Path::new(&cwd)).into_iter().map(|p| p.display().to_string()).collect();
            if !files.is_empty() {
                let _ = app.emit_to("main", "open-files", files);
            }
            focus_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let data_dir = app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("TekPix"));
            std::fs::create_dir_all(&data_dir).ok();
            let settings = Settings::load(&data_dir.join("settings.json"));
            app.manage(AppState::new(data_dir, settings, startup));
            if let Some(w) = app.get_webview_window("main") {
                remove_accent_border(&w);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_image, open_image_bytes, render_image, look_previews, export_image, estimate_export, preview_export, copy_image,
            save_project, open_project, release_sources, open_external, get_settings, set_settings, clear_local_data, startup_files, app_info
        ])
        .build(tauri::generate_context!())
        .expect("error while starting TekPix")
        .run(|_app, _event| {
            // macOS hands files over as an "opened" event instead of command-line arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                let paths: Vec<String> = urls.iter().filter_map(|u| u.to_file_path().ok()).filter(|p| cli::is_openable(p)).map(|p| p.display().to_string()).collect();
                if !paths.is_empty() {
                    let _ = _app.emit_to("main", "open-files", paths);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tekpix_core::fixtures;

    fn state(dir: &Path) -> AppState {
        AppState::new(dir.to_path_buf(), Settings::default(), vec![])
    }

    #[test]
    fn diagnose_passes_with_the_real_config() {
        let r = diagnose();
        println!("{}", r.to_text());
        assert!(r.ok, "{}", r.to_text());
        assert!(LINKED_CRATES.lines().count() > 50, "linked crate list is empty");
    }

    #[test]
    fn config_is_offline_and_frameless() {
        let v: serde_json::Value = serde_json::from_str(TAURI_CONF).unwrap();
        let csp = v["app"]["security"]["csp"].as_str().unwrap();
        assert!(csp.contains("img-src 'self' data: blob:"));
        assert!(!csp.contains("https:") && !csp.contains("github"), "{csp}");
        assert_eq!(v["app"]["windows"][0]["decorations"], json!(false));
        assert_eq!(v["app"]["windows"][0]["shadow"], json!(false));
        assert_eq!(v["productName"], json!("TekPix"));
        assert_eq!(v["version"].as_str(), Some(tekpix_core::VERSION));
        let caps: serde_json::Value = serde_json::from_str(CAPABILITIES).unwrap();
        let perms = caps["permissions"].to_string();
        for bad in ["opener", "http", "shell", "fs:", "clipboard"] {
            assert!(!perms.contains(bad), "{bad} in {perms}");
        }
    }

    #[test]
    fn only_our_own_links_open() {
        assert!(check_link("https://github.com/Napistu69/TekPix/releases").is_ok());
        assert!(check_link("https://overseer.ae").is_ok());
        for bad in ["https://evil.example", "http://overseer.ae", "file:///C:/Windows/system32/calc.exe", "https://github.com/Napistu69/TekPix/../../x"] {
            assert!(check_link(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn open_render_and_project_round_trip() {
        let d = tempfile::tempdir().unwrap();
        let st = state(d.path());
        let photo = d.path().join("photo.jpg");
        std::fs::write(&photo, fixtures::tagged_jpeg(&fixtures::halves(40, 20), 6)).unwrap();
        let o = open_path(&st, &photo).unwrap();
        assert_eq!((o.width, o.height, o.format.as_str(), o.meta.gps), (20, 40, "JPG", true));
        assert_eq!(st.settings.lock().unwrap().recent, vec![photo.display().to_string()]);
        let img = st.source(&o.id).unwrap();
        let mut pl = Pipeline::default();
        pl.rotate = 1;
        assert_eq!(ops::render(&img, &pl, None, None).dimensions(), (40, 20));

        let mut p = Project::new("t", "custom", project::Canvas { width: 20, height: 40, background: "#000000".into() });
        p.images.push(project::ImageLayer { id: "L1".into(), source: o.id.clone(), pipeline: pl.clone() });
        p.layers = json!({"objects": [{"type": "Image", "tpId": "L1"}]});
        let pp = d.path().join("a.tekpix");
        save_project_to(&st, &pp, p.clone()).unwrap();
        let text = std::fs::read_to_string(&pp).unwrap();
        assert!(!text.contains("TekCam"), "projects keep no camera metadata");
        let st2 = state(d.path());
        let loaded = open_project_from(&st2, &pp).unwrap();
        assert_eq!(loaded.images.len(), 1);
        assert_eq!(loaded.project.images[0].source, loaded.images[0].id);
        assert_eq!(loaded.project.images[0].pipeline, pl);
        assert_eq!(*st2.source(&loaded.images[0].id).unwrap(), *img);
        assert!(loaded.project.sources.iter().all(|s| s.png.is_empty()), "pixels stay on the Rust side");

        let mut missing = p.clone();
        missing.images[0].source = "nope".into();
        assert!(save_project_to(&st, &pp, missing).is_err());
        assert!(open_path(&st, &d.path().join("none.png")).is_err());
    }

    /// Shapes the window reads (src/lib/types.ts). If one changes here, change it there too.
    #[test]
    fn response_shapes_match_the_frontend() {
        let o = OpenedImage { id: "s1".into(), name: "a".into(), width: 1, height: 1, format: "PNG".into(), meta: MetaSummary::default(), path: None };
        let v = serde_json::to_value(&o).unwrap();
        for k in ["id", "name", "width", "height", "format", "meta", "path"] {
            assert!(v.get(k).is_some(), "OpenedImage.{k}");
        }
        for k in ["exifFields", "gps", "camera", "taken", "orientation"] {
            assert!(v["meta"].get(k).is_some(), "MetaSummary.{k}");
        }
        let r = serde_json::to_value(ExportResult { size: 1, quality: 2, fits: true, message: "m".into(), path: None, preview: None }).unwrap();
        for k in ["size", "quality", "fits", "message", "path", "preview"] {
            assert!(r.get(k).is_some(), "ExportResult.{k}");
        }
        let f: FrameOptions = serde_json::from_value(json!({"regions": [{"kind": "redact", "x": 1, "y": 2, "w": 3, "h": 4, "strength": 0, "color": "#000000"}], "options": {"format": "webp", "quality": 80, "avifSpeed": 6, "background": "#ffffff", "targetKb": null}, "path": "/tmp/x.webp", "maxSide": 640})).unwrap();
        assert_eq!((f.regions.len(), f.options.format, f.max_side), (1, export::Format::Webp, Some(640)));
        let pl: Pipeline = serde_json::from_value(json!({"rotate": 1, "flipH": false, "flipV": true, "straighten": 2.5, "crop": {"x": 0, "y": 0, "w": 0.5, "h": 0.5}, "adjust": {"brightness": 1, "contrast": 2, "saturation": 3, "temperature": 4, "sharpen": 5, "vignette": 6}, "look": "soft-matte", "lookStrength": 80})).unwrap();
        assert!(pl.flip_v && pl.look.as_deref() == Some("soft-matte"));
        let s: Settings = serde_json::from_value(json!({"theme": "jungle", "exportFormat": "avif", "exportQuality": 70, "updateCheck": true})).unwrap();
        assert_eq!(s.normalized().export_format, export::Format::Avif);
        let info = serde_json::to_value(app_info()).unwrap();
        assert_eq!(info["looks"].as_array().unwrap().len(), 10);
    }
}
