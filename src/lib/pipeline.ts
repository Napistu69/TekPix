import type { Adjustments, Pipeline } from "./types";

/** The ten looks, in the same order and with the same ids as crates/tekpix-core/src/looks.rs. */
export const LOOKS: { id: string; name: string }[] = [
  { id: "ember-glow", name: "Ember Glow" },
  { id: "jungle-lush", name: "Jungle Lush" },
  { id: "crisp-studio", name: "Crisp Studio" },
  { id: "film-warm", name: "Film Warm" },
  { id: "cool-slate", name: "Cool Slate" },
  { id: "mono-contrast", name: "High Contrast B&W" },
  { id: "vintage-fade", name: "Vintage Fade" },
  { id: "golden-hour", name: "Golden Hour" },
  { id: "cinematic-teal", name: "Cinematic Teal" },
  { id: "soft-matte", name: "Soft Matte" },
];

export const SLIDERS: { key: keyof Adjustments; label: string; min: number; max: number }[] = [
  { key: "brightness", label: "Brightness", min: -100, max: 100 },
  { key: "contrast", label: "Contrast", min: -100, max: 100 },
  { key: "saturation", label: "Saturation", min: -100, max: 100 },
  { key: "temperature", label: "Temperature", min: -100, max: 100 },
  { key: "sharpen", label: "Sharpen", min: 0, max: 100 },
  { key: "vignette", label: "Vignette", min: 0, max: 100 },
];

export const NO_ADJUST: Adjustments = { brightness: 0, contrast: 0, saturation: 0, temperature: 0, sharpen: 0, vignette: 0 };

export function defaultPipeline(): Pipeline {
  return { rotate: 0, flipH: false, flipV: false, straighten: 0, crop: null, adjust: { ...NO_ADJUST }, look: null, lookStrength: 100 };
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Same rules as Pipeline::normalized() in ops.rs. */
export function normalizePipeline(p: Partial<Pipeline> | null | undefined): Pipeline {
  const d = defaultPipeline();
  const src = p ?? {};
  const adjust = { ...NO_ADJUST };
  for (const s of SLIDERS) adjust[s.key] = clamp(src.adjust?.[s.key], s.min, s.max, 0);
  return {
    rotate: (((Math.round(Number(src.rotate) || 0)) % 4) + 4) % 4,
    flipH: src.flipH === true,
    flipV: src.flipV === true,
    straighten: clamp(src.straighten, -45, 45, 0),
    crop: src.crop ?? d.crop,
    adjust,
    look: LOOKS.some((l) => l.id === src.look) ? (src.look as string) : null,
    lookStrength: clamp(src.lookStrength, 0, 100, 100),
  };
}

export function isDefaultPipeline(p: Pipeline): boolean {
  return JSON.stringify(normalizePipeline(p)) === JSON.stringify(defaultPipeline());
}

/** Size after quarter turns and crop (before resize), as in Pipeline::output_size. */
export function outputSize(p: Pipeline, w: number, h: number): [number, number] {
  const [tw, th] = p.rotate % 2 === 1 ? [h, w] : [w, h];
  if (!p.crop) return [tw, th];
  return [Math.max(1, Math.round(p.crop.w * tw)), Math.max(1, Math.round(p.crop.h * th))];
}
