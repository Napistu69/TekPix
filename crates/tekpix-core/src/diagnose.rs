//! "tekpix --diagnose": a headless self-check of the whole engine plus the app's offline
//! settings. Prints one PASS/FAIL line per check and "RESULT: PASS" when all pass.
use std::time::Instant;

use image::{ImageFormat, RgbaImage};

use crate::export::{self, ExportOptions, Format};
use crate::ops::{self, Pipeline};
use crate::redact::{Region, RegionKind};
use crate::{decode, fixtures, looks, metadata, project, redact};

pub struct Check {
    pub name: &'static str,
    pub ok: bool,
    pub detail: String,
    pub ms: u128,
}

pub struct Report {
    pub ok: bool,
    pub checks: Vec<Check>,
}

impl Report {
    pub fn to_text(&self) -> String {
        let mut s = format!("TekPix {} self-check ({} {})\n", crate::VERSION, std::env::consts::OS, std::env::consts::ARCH);
        for c in &self.checks {
            s.push_str(&format!("{}  {:<32} {} ({} ms)\n", if c.ok { "PASS" } else { "FAIL" }, c.name, c.detail, c.ms));
        }
        let passed = self.checks.iter().filter(|c| c.ok).count();
        s.push_str(&format!("RESULT: {} ({passed}/{} checks passed)", if self.ok { "PASS" } else { "FAIL" }, self.checks.len()));
        s
    }
}

fn ensure(cond: bool, msg: impl Into<String>) -> Result<(), String> {
    if cond { Ok(()) } else { Err(msg.into()) }
}

/// Crates that would mean the app could talk to the network or report on its user.
pub const FORBIDDEN_CRATES: [&str; 14] = [
    "reqwest", "hyper", "ureq", "curl", "isahc", "surf", "attohttpc", "tauri-plugin-http", "tauri-plugin-shell",
    "tauri-plugin-updater", "sentry", "tauri-plugin-websocket", "tokio-tungstenite", "minreq",
];

fn check_decode() -> Result<String, String> {
    let src = fixtures::halves(64, 32);
    let d = decode::decode(&fixtures::tagged_jpeg(&src, 6))?;
    ensure(d.image.dimensions() == (32, 64), format!("JPEG with orientation 6 came in as {:?}, not upright 32x64", d.image.dimensions()))?;
    let top = d.image.get_pixel(16, 8).0;
    ensure(top[0] > 180 && top[2] < 90, "orientation turned the wrong way")?;
    let g = fixtures::gradient(20, 10);
    let mut n = 1;
    for f in [ImageFormat::Png, ImageFormat::WebP, ImageFormat::Bmp, ImageFormat::Gif] {
        let back = decode::decode(&fixtures::encode_with_image(&g, f))?;
        ensure(back.image.dimensions() == (20, 10), format!("{f:?} decoded at the wrong size"))?;
        n += 1;
    }
    let p = decode::decode(&fixtures::tagged_png(&src, 6))?;
    ensure(p.image.dimensions() == (32, 64), "PNG eXIf orientation not applied")?;
    Ok(format!("{n} formats opened; EXIF orientation 6 turned upright (JPEG and PNG)"))
}

fn check_geometry() -> Result<String, String> {
    let img = fixtures::photo_like(400, 300);
    let c = ops::crop(&img, 50, 40, 300, 200)?;
    ensure(c.dimensions() == (300, 200), "crop size")?;
    let r = ops::resize(&c, 150, 100);
    ensure(r.dimensions() == (150, 100), "resize size")?;
    let q = ops::rotate_quarter(&r, 1);
    ensure(q.dimensions() == (100, 150), "quarter turn")?;
    let s = ops::straighten(&r, 7.5);
    ensure(s.dimensions() == (150, 100) && s.get_pixel(0, 0)[3] == 255 && s.get_pixel(149, 99)[3] == 255, "straighten left empty corners")?;
    Ok("crop 300x200, Lanczos3 resize 150x100, 90° turn, 7.5° straighten with full corners".into())
}

fn check_adjust_and_looks() -> Result<String, String> {
    let src = fixtures::photo_like(120, 90);
    let mut p = Pipeline::default();
    p.adjust.brightness = 20.0;
    p.adjust.contrast = 15.0;
    p.adjust.saturation = 10.0;
    p.adjust.temperature = 12.0;
    p.adjust.sharpen = 30.0;
    p.adjust.vignette = 40.0;
    let adj = ops::render(&src, &p, None, None);
    ensure(adj != src, "adjustments changed nothing")?;
    let mut changed = 0;
    for l in &looks::LOOKS {
        let mut q = p.clone();
        q.look = Some(l.id.into());
        if ops::render(&src, &q, None, None) != adj {
            changed += 1;
        }
    }
    ensure(changed == 10, format!("only {changed} of 10 looks changed the picture"))?;
    Ok("6 adjustments + all 10 looks apply".into())
}

fn check_redaction() -> Result<String, String> {
    let src = fixtures::secret_text(200, 80);
    let mut img = src.clone();
    let regions = vec![
        Region { kind: RegionKind::Redact, x: 10.0, y: 10.0, w: 80.0, h: 30.0, strength: 0.0, color: None },
        Region { kind: RegionKind::Pixelate, x: 100.0, y: 10.0, w: 40.0, h: 40.0, strength: 10.0, color: None },
        Region { kind: RegionKind::Blur, x: 150.0, y: 10.0, w: 40.0, h: 40.0, strength: 0.0, color: None },
    ];
    ensure(redact::apply_regions(&mut img, &regions) == 3, "not every region applied")?;
    // Through a real export and back: the redacted box is solid black in the file itself.
    let png = export::encode_png(&img)?;
    let back = decode::decode(&png)?.image;
    let solid = (10..40).all(|y| (10..90).all(|x| back.get_pixel(x, y).0 == [0, 0, 0, 255]));
    ensure(solid, "redacted pixels survived in the exported file")?;
    ensure((10..40).any(|y| (10..90).any(|x| src.get_pixel(x, y).0 != [0, 0, 0, 255])), "test picture had no detail to hide")?;
    Ok("solid redact burned into the exported PNG (2,400 px replaced); pixelate and blur applied".into())
}

fn check_formats(img: &RgbaImage) -> Result<String, String> {
    let mut parts = vec![];
    for f in Format::ALL {
        let out = export::export(img, &ExportOptions { format: f, quality: 80, avif_speed: 8, ..Default::default() })?;
        let back = decode_any(&out.bytes, f)?;
        ensure(back == img.dimensions(), format!("{} came back at {back:?}", f.label()))?;
        parts.push(format!("{} {}", f.label(), export::kb(out.size)));
    }
    Ok(parts.join(", "))
}

/// AVIF is not decoded by TekPix (it only writes it), so check its container instead.
fn decode_any(bytes: &[u8], f: Format) -> Result<(u32, u32), String> {
    if f == Format::Avif {
        return export::avif_dimensions(bytes).ok_or_else(|| "AVIF file has no readable size".to_string());
    }
    Ok(decode::decode(bytes)?.image.dimensions())
}

fn check_metadata() -> Result<String, String> {
    let tagged = fixtures::tagged_jpeg(&fixtures::photo_like(96, 64), 1);
    let before = metadata::scan(&tagged);
    ensure(before.exif && before.gps && before.xmp && before.iptc, "test photo is missing its tags")?;
    let d = decode::decode(&tagged)?;
    for f in Format::ALL {
        let out = export::export(&d.image, &ExportOptions { format: f, avif_speed: 9, ..Default::default() })?;
        let s = metadata::scan(&out.bytes);
        ensure(s.clean(), format!("{} export still has {}", f.label(), s.found.join(", ")))?;
    }
    Ok(format!("input had EXIF, GPS, XMP, IPTC ({}); 0 metadata bytes in PNG, JPG, WebP and AVIF", d.meta.describe()))
}

fn check_target_size() -> Result<String, String> {
    let img = fixtures::photo_like(320, 240);
    let r = export::export(&img, &ExportOptions { format: Format::Jpg, quality: 95, target_kb: Some(12), ..Default::default() })?;
    ensure(r.fits && r.size <= 12 * 1024, format!("JPG target 12 KB gave {} bytes", r.size))?;
    let w = export::export(&img, &ExportOptions { format: Format::Webp, quality: 95, target_kb: Some(10), ..Default::default() })?;
    ensure(w.fits && w.size <= 10 * 1024, format!("WebP target 10 KB gave {} bytes", w.size))?;
    Ok(format!("JPG under 12 KB at quality {}, WebP under 10 KB at quality {}", r.quality, w.quality))
}

fn check_project() -> Result<String, String> {
    let dir = std::env::temp_dir().join(format!("tekpix-diagnose-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("check.tekpix");
    let mut p = project::Project::new("Check", "youtube", project::Canvas { width: 1280, height: 720, background: "#000000".into() });
    let img = fixtures::gradient(32, 18);
    p.sources.push(project::encode_source("s1", "a.png", &img)?);
    p.images.push(project::ImageLayer { id: "L1".into(), source: "s1".into(), pipeline: Pipeline { look: Some("golden-hour".into()), ..Default::default() } });
    p.layers = serde_json::json!({ "objects": [{ "type": "IText", "text": "Hi" }] });
    let res = (|| {
        project::save(&path, &p)?;
        let back = project::load(&path)?;
        ensure(back == p, "project changed on the way through")?;
        ensure(project::decode_source(&back.sources[0])? == img, "picture changed on the way through")?;
        Ok(format!("saved and reopened identically ({} bytes)", std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    res
}

fn check_offline(linked: &str, conf: &str, caps: &str) -> Result<String, String> {
    let crates: Vec<&str> = linked.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    ensure(crates.len() > 50, "the linked crate list is missing")?;
    let bad: Vec<&&str> = crates.iter().filter(|c| FORBIDDEN_CRATES.contains(c)).collect();
    ensure(bad.is_empty(), format!("network or telemetry crates linked: {bad:?}"))?;
    let v: serde_json::Value = serde_json::from_str(conf).map_err(|e| e.to_string())?;
    let csp = v["app"]["security"]["csp"].as_str().unwrap_or("");
    ensure(csp.contains("default-src 'self'"), "no CSP")?;
    let remote = csp.split_whitespace().map(|t| t.trim_end_matches(';')).any(|t| (t.starts_with("http") || t.starts_with("wss:") || t == "https:" || t == "*") && t != "http://ipc.localhost");
    ensure(!remote, format!("CSP allows a remote origin: {csp}"))?;
    ensure(v["app"]["windows"][0]["decorations"] == serde_json::json!(false), "window is not frameless")?;
    let c: serde_json::Value = serde_json::from_str(caps).map_err(|e| e.to_string())?;
    let perms = c["permissions"].to_string();
    for word in ["http", "shell", "fs:", "opener", "updater", "websocket"] {
        ensure(!perms.contains(word), format!("window permission includes {word}"))?;
    }
    ensure(!crate::settings::Settings::default().update_check, "update reminder is on by default")?;
    Ok(format!("{} crates linked, none can reach the network; CSP blocks remote origins; no http/shell/fs permissions; update reminder off", crates.len()))
}

pub fn run(linked: &str, conf: &str, caps: &str) -> Report {
    let img = fixtures::photo_like(160, 90);
    let tests: Vec<(&'static str, Box<dyn Fn() -> Result<String, String>>)> = vec![
        ("Decode + EXIF orientation", Box::new(check_decode)),
        ("Crop / rotate / straighten / resize", Box::new(check_geometry)),
        ("Adjust + 10 looks", Box::new(check_adjust_and_looks)),
        ("Burn-in redaction", Box::new(check_redaction)),
        ("Export PNG, JPG, WebP, AVIF", Box::new(move || check_formats(&img))),
        ("Metadata strip (EXIF/GPS/XMP/IPTC)", Box::new(check_metadata)),
        ("Target size mode", Box::new(check_target_size)),
        (".tekpix round trip", Box::new(check_project)),
        ("Offline and private", Box::new(move || check_offline(linked, conf, caps))),
    ];
    let mut checks = vec![];
    for (name, f) in tests {
        let t = Instant::now();
        let r = f();
        let ms = t.elapsed().as_millis();
        match r {
            Ok(detail) => checks.push(Check { name, ok: true, detail, ms }),
            Err(detail) => checks.push(Check { name, ok: false, detail, ms }),
        }
    }
    Report { ok: checks.iter().all(|c| c.ok), checks }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONF: &str = r#"{"app":{"windows":[{"decorations":false}],"security":{"csp":"default-src 'self'; connect-src ipc: http://ipc.localhost; object-src 'none'"}}}"#;
    const CAPS: &str = r#"{"permissions":["core:default","dialog:allow-open"]}"#;

    fn linked() -> String {
        (0..60).map(|i| format!("crate{i}")).collect::<Vec<_>>().join("\n")
    }

    #[test]
    fn engine_checks_pass() {
        let r = run(&linked(), CONF, CAPS);
        let text = r.to_text();
        println!("{text}");
        assert!(r.ok, "{text}");
        assert_eq!(r.checks.len(), 9);
        assert!(text.ends_with("RESULT: PASS (9/9 checks passed)"));
    }

    #[test]
    fn offline_check_catches_leaks() {
        let with_http = format!("{}\nreqwest", linked());
        assert!(check_offline(&with_http, CONF, CAPS).is_err());
        let remote = CONF.replace("http://ipc.localhost", "http://ipc.localhost https://example.com");
        assert!(check_offline(&linked(), &remote, CAPS).is_err());
        let remote_end = CONF.replace("http://ipc.localhost;", "http://ipc.localhost https://example.com;");
        assert!(check_offline(&linked(), &remote_end, CAPS).is_err());
        assert!(check_offline(&linked(), CONF, r#"{"permissions":["http:default"]}"#).is_err());
        assert!(check_offline(&linked(), CONF, r#"{"permissions":["shell:allow-open"]}"#).is_err());
        assert!(check_offline("", CONF, CAPS).is_err());
    }
}
