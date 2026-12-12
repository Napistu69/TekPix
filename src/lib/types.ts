// Shapes shared with the Rust side (src-tauri/src/lib.rs and crates/tekpix-core). Field names
// match serde's camelCase output; a Rust test checks the Rust half.
export type ThemeName = "ember" | "jungle" | "custom";
export type Format = "png" | "jpg" | "webp" | "avif";

export interface CustomColours { text: string | null; accent: string | null; background: string | null; button: string | null }

export interface Settings {
  theme: ThemeName;
  custom: CustomColours;
  fontFamily: string;
  fontSize: number;
  exportFormat: Format;
  exportQuality: number;
  avifSpeed: number;
  rememberRecent: boolean;
  /** Off by default. When on, About offers to open the releases page (after a confirm). */
  updateCheck: boolean;
  recent: string[];
}

export interface MetaSummary { exifFields: number; gps: boolean; camera: string | null; taken: string | null; orientation: number }

export interface OpenedImage { id: string; name: string; width: number; height: number; format: string; meta: MetaSummary; path: string | null }

export interface Adjustments { brightness: number; contrast: number; saturation: number; temperature: number; sharpen: number; vignette: number }
export interface CropRect { x: number; y: number; w: number; h: number }
export interface Pipeline {
  rotate: number; flipH: boolean; flipV: boolean; straighten: number; crop: CropRect | null;
  adjust: Adjustments; look: string | null; lookStrength: number;
}

export type RegionKind = "blur" | "pixelate" | "redact";
export interface Region { kind: RegionKind; x: number; y: number; w: number; h: number; strength: number; color: string | null }

export interface ExportOptions { format: Format; quality: number; avifSpeed: number; background: string; targetKb: number | null }
export interface ExportResult { size: number; quality: number; fits: boolean; message: string; path: string | null; preview: string | null }
export interface LookPreview { id: string; name: string; blurb: string; png: string }

/** Raw pixels: what render_image returns and what export commands take. */
export interface Bitmap { width: number; height: number; rgba: Uint8ClampedArray }

export interface CanvasInfo { width: number; height: number; background: string }
export interface ImageLayer { id: string; source: string; pipeline: Pipeline }
export interface SourceImage { id: string; name: string; width: number; height: number; png: string }
export interface Project {
  format: string; version: number; appVersion: string; note: string; title: string; preset: string;
  canvas: CanvasInfo; images: ImageLayer[]; layers: unknown; sources: SourceImage[];
}
export interface LoadedProject { project: Project; images: OpenedImage[]; path: string }
export interface AppInfo { version: string; os: string; looks: [string, string][] }
