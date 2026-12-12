// One interface over two backends: the Rust side inside the desktop app (Tauri), and an
// in-memory preview backend for the browser, screenshots and tests.
import type { AppInfo, Bitmap, ExportOptions, ExportResult, LoadedProject, LookPreview, OpenedImage, Pipeline, Project, Region, Settings } from "./types";
import { DEFAULT_SETTINGS, normalizeSettings } from "./theme";
import { jsonHeader, packBitmap, unpackBitmap, formatInfo } from "./format";
import { LOOKS, outputSize } from "./pipeline";

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const VERSION = "0.1.0";
export const LINKS = { github: "https://github.com/Napistu69/TekPix", releases: "https://github.com/Napistu69/TekPix/releases", overseer: "https://overseer.ae" };
export const IMAGE_EXTS = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

export interface Api {
  desktop: boolean;
  // The 17 commands in src-tauri/src/lib.rs
  openImage(path: string): Promise<OpenedImage>;
  openImageBytes(name: string, bytes: Uint8Array): Promise<OpenedImage>;
  renderImage(source: string, pipeline: Pipeline, width: number | null, height: number | null, maxSide: number | null): Promise<Bitmap>;
  lookPreviews(source: string, pipeline: Pipeline, size: number): Promise<LookPreview[]>;
  exportImage(frame: Bitmap, regions: Region[], options: ExportOptions, path: string): Promise<ExportResult>;
  estimateExport(frame: Bitmap, regions: Region[], options: ExportOptions): Promise<ExportResult>;
  previewExport(frame: Bitmap, regions: Region[], maxSide: number): Promise<ExportResult>;
  copyImage(frame: Bitmap, regions: Region[]): Promise<ExportResult>;
  saveProject(path: string, project: Project): Promise<string>;
  openProject(path: string): Promise<LoadedProject>;
  releaseSources(keep: string[]): Promise<number>;
  openExternal(url: string): Promise<void>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<Settings>;
  clearLocalData(): Promise<Settings>;
  startupFiles(): Promise<string[]>;
  appInfo(): Promise<AppInfo>;
  // Window helpers (dialog plugin and events)
  pickOpen(kind: "image" | "project" | "any"): Promise<string | null>;
  pickSave(suggested: string, kind: "export" | "project", ext: string): Promise<string | null>;
  ask(message: string, title: string, ok?: string, cancel?: string): Promise<boolean>;
  onOpenFiles(cb: (paths: string[]) => void): () => void;
  onDropFiles(cb: (paths: string[]) => void): () => void;
}

/** Each Api method and the Rust command it calls. A test checks this against lib.rs. */
export const COMMANDS = {
  openImage: "open_image", openImageBytes: "open_image_bytes", renderImage: "render_image", lookPreviews: "look_previews",
  exportImage: "export_image", estimateExport: "estimate_export", previewExport: "preview_export", copyImage: "copy_image",
  saveProject: "save_project", openProject: "open_project", releaseSources: "release_sources", openExternal: "open_external",
  getSettings: "get_settings", setSettings: "set_settings", clearLocalData: "clear_local_data", startupFiles: "startup_files", appInfo: "app_info",
} as const;

/** Commands that take raw bytes in the body and their options in the x-tekpix header. */
export const RAW_COMMANDS = new Set<string>(["open_image_bytes", "export_image", "estimate_export", "preview_export", "copy_image"]);

const FILTERS = {
  image: [{ name: "Pictures", extensions: IMAGE_EXTS }],
  project: [{ name: "TekPix project", extensions: ["tekpix"] }],
  any: [{ name: "Pictures and TekPix projects", extensions: [...IMAGE_EXTS, "tekpix"] }],
};

/**
 * Put a PNG on the clipboard with the web Clipboard API. The ClipboardItem is made straight away
 * (with a promise for the picture) so it still counts as part of the click or key press.
 */
export async function copyPng(job: Promise<ExportResult>): Promise<ExportResult> {
  let result: ExportResult | null = null;
  const blob = job.then(async (r) => {
    result = r;
    if (!r.preview) throw new Error("Nothing to copy.");
    // Decoded here rather than fetched: the strict CSP does not let the window fetch data: URLs.
    const b64 = r.preview.slice(r.preview.indexOf(",") + 1);
    return new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" });
  });
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("This window cannot use the clipboard. Export to a file instead.");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  const r = result ?? (await job);
  return { ...r, preview: null };
}

export async function tauriApi(): Promise<Api> {
  const { invoke } = await import("@tauri-apps/api/core");
  const dialog = await import("@tauri-apps/plugin-dialog");
  const { listen } = await import("@tauri-apps/api/event");
  const raw = <T,>(cmd: string, bytes: Uint8Array, header: unknown) => invoke<T>(cmd, bytes, { headers: { "x-tekpix": jsonHeader(header) } });
  const frame = (cmd: string, f: Bitmap, header: Record<string, unknown>) => raw<ExportResult>(cmd, packBitmap(f), header);
  const sub = (event: string, cb: (paths: string[]) => void) => {
    let off: (() => void) | undefined;
    let dead = false;
    void listen<string[]>(event, (e) => cb(e.payload)).then((u) => { if (dead) u(); else off = u; });
    return () => { dead = true; off?.(); };
  };
  return {
    desktop: true,
    openImage: (path) => invoke("open_image", { path }),
    openImageBytes: (name, bytes) => raw("open_image_bytes", bytes, { name }),
    renderImage: async (source, pipeline, width, height, maxSide) => unpackBitmap(await invoke<ArrayBuffer>("render_image", { source, pipeline, width, height, maxSide })),
    lookPreviews: (source, pipeline, size) => invoke("look_previews", { source, pipeline, size }),
    exportImage: (f, regions, options, path) => frame("export_image", f, { regions, options, path }),
    estimateExport: (f, regions, options) => frame("estimate_export", f, { regions, options }),
    previewExport: (f, regions, maxSide) => frame("preview_export", f, { regions, maxSide }),
    copyImage: (f, regions) => copyPng(frame("copy_image", f, { regions })),
    saveProject: (path, project) => invoke("save_project", { path, project }),
    openProject: (path) => invoke("open_project", { path }),
    releaseSources: (keep) => invoke("release_sources", { keep }),
    openExternal: (url) => invoke("open_external", { url }),
    getSettings: async () => normalizeSettings(await invoke<Settings>("get_settings")),
    setSettings: async (settings) => normalizeSettings(await invoke<Settings>("set_settings", { settings })),
    clearLocalData: async () => normalizeSettings(await invoke<Settings>("clear_local_data")),
    startupFiles: () => invoke("startup_files"),
    appInfo: () => invoke("app_info"),
    pickOpen: async (kind) => {
      const r = await dialog.open({ multiple: false, directory: false, filters: FILTERS[kind], title: kind === "project" ? "Open a TekPix project" : "Open a picture" });
      return typeof r === "string" ? r : null;
    },
    pickSave: async (suggested, kind, ext) => {
      const filters = kind === "project" ? FILTERS.project : [{ name: ext.toUpperCase() + " picture", extensions: ext === "jpg" ? ["jpg", "jpeg"] : [ext] }];
      return (await dialog.save({ defaultPath: suggested, filters, title: kind === "project" ? "Save project" : "Export picture" })) ?? null;
    },
    ask: (message, title, ok = "OK", cancel = "Cancel") => dialog.ask(message, { title, kind: "warning", okLabel: ok, cancelLabel: cancel }),
    onOpenFiles: (cb) => sub("open-files", cb),
    onDropFiles: (cb) => {
      let off: (() => void) | undefined;
      let dead = false;
      void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type === "drop") cb(e.payload.paths);
      })).then((u) => { if (dead) u(); else off = u; });
      return () => { dead = true; off?.(); };
    },
  };
}

// ---------- Preview backend (browser, screenshots, tests) ----------

/** A made-up landscape photo, drawn in code: sky, sun, hills, a lake. */
export function demoPhoto(w: number, h: number): Bitmap {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = x / w, fy = y / h;
      let r = 40 + 200 * fy, g = 70 + 90 * fy, b = 150 - 40 * fy;
      const sd = Math.hypot(fx - 0.72, (fy - 0.3) * (h / w));
      if (sd < 0.07) { r = 255; g = 214; b = 120; } else if (sd < 0.16) { const t = 1 - (sd - 0.07) / 0.09; r += (255 - r) * t * 0.6; g += (190 - g) * t * 0.5; }
      const hill1 = 0.62 + 0.08 * Math.sin(fx * 6.5 + 1.2);
      const hill2 = 0.72 + 0.05 * Math.sin(fx * 11 + 0.3);
      if (fy > hill1) { r = 120 - 60 * fy; g = 70 + 30 * Math.sin(fx * 40); b = 50; }
      if (fy > hill2) { r = 40; g = 90 + 40 * fy; b = 45; }
      if (fy > 0.86) { r = 30 + 40 * fx; g = 90; b = 140 + 30 * Math.sin(fx * 90 + fy * 30); }
      const i = (y * w + x) * 4;
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}

function resizeNearest(b: Bitmap, w: number, h: number): Bitmap {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(b.width - 1, Math.floor((x / w) * b.width)), sy = Math.min(b.height - 1, Math.floor((y / h) * b.height));
    out.set(b.rgba.subarray((sy * b.width + sx) * 4, (sy * b.width + sx) * 4 + 4), (y * w + x) * 4);
  }
  return { width: w, height: h, rgba: out };
}

export function mockApi(seed?: Partial<Settings>): Api {
  let settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...(seed ?? {}) });
  const sources = new Map<string, { name: string; bmp: Bitmap }>();
  let next = 1;
  const add = (name: string, bmp: Bitmap): OpenedImage => {
    const id = "s" + next++;
    sources.set(id, { name, bmp });
    return { id, name, width: bmp.width, height: bmp.height, format: "PNG", meta: { exifFields: 0, gps: false, camera: null, taken: null, orientation: 0 }, path: null };
  };
  const get = (id: string) => { const s = sources.get(id); if (!s) throw new Error("That picture is no longer open."); return s; };
  const fakeSize = (f: Bitmap, o: ExportOptions) => Math.round((f.width * f.height * (o.format === "png" ? 1.6 : formatInfo(o.format).lossy ? o.quality / 220 : 1)) / (o.format === "avif" ? 2.2 : 1));
  return {
    desktop: false,
    openImage: async (path) => { const o = add(path.split(/[\\/]/).pop() || "photo.jpg", demoPhoto(1600, 1000)); return { ...o, path, format: "JPG", meta: { exifFields: 18, gps: true, camera: "Demo Camera", taken: "2026:12:11 10:00:00", orientation: 1 } }; },
    openImageBytes: async (name) => add(name, demoPhoto(1280, 720)),
    renderImage: async (source, pipeline, width, height, maxSide) => {
      const s = get(source).bmp;
      const [ow, oh] = outputSize(pipeline, s.width, s.height);
      let w = ow, h = oh;
      if (width && height) { w = width; h = height; } else if (maxSide && Math.max(ow, oh) > maxSide) { const k = maxSide / Math.max(ow, oh); w = Math.round(ow * k); h = Math.round(oh * k); }
      const out = resizeNearest(s, w, h);
      const b = pipeline.adjust.brightness * 0.6;
      if (b) for (let i = 0; i < out.rgba.length; i += 4) { out.rgba[i] += b; out.rgba[i + 1] += b; out.rgba[i + 2] += b; }
      return out;
    },
    lookPreviews: async () => LOOKS.map((l) => ({ id: l.id, name: l.name, blurb: "", png: "data:image/png;base64," })),
    exportImage: async (f, _r, o, path) => ({ size: fakeSize(f, o), quality: o.quality, fits: true, message: "", path, preview: null }),
    estimateExport: async (f, _r, o) => ({ size: fakeSize(f, o), quality: o.quality, fits: true, message: "", path: null, preview: null }),
    previewExport: async () => ({ size: 0, quality: 0, fits: true, message: "", path: null, preview: "data:image/png;base64," }),
    copyImage: async (f) => ({ size: f.rgba.length, quality: 100, fits: true, message: "Copied " + f.width + " x " + f.height + " picture.", path: null, preview: null }),
    saveProject: async (path) => path,
    openProject: async (path) => { throw new Error("Projects open in the desktop app (" + path + ")."); },
    releaseSources: async (keep) => { for (const k of [...sources.keys()]) if (!keep.includes(k)) sources.delete(k); return sources.size; },
    openExternal: async () => undefined,
    getSettings: async () => settings,
    setSettings: async (s) => (settings = normalizeSettings(s)),
    clearLocalData: async () => (settings = normalizeSettings(DEFAULT_SETTINGS)),
    startupFiles: async () => [],
    appInfo: async () => ({ version: VERSION, os: "browser", looks: LOOKS.map((l) => [l.id, l.name] as [string, string]) }),
    pickOpen: async (kind) => (kind === "project" ? null : "demo-photo.jpg"),
    pickSave: async (s) => s,
    ask: async () => true,
    onOpenFiles: () => () => undefined,
    onDropFiles: () => () => undefined,
  };
}

export async function getApi(): Promise<Api> {
  return isDesktop ? tauriApi() : mockApi();
}
