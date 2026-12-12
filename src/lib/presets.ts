// Canvas size presets shown first ("Thumbnail in a minute"). Platform sizes change; these
// were checked on 2026-12-12.
export interface Preset { id: string; label: string; width: number; height: number; hint: string }

export const PRESETS: Preset[] = [
  { id: "youtube", label: "YouTube Thumbnail", width: 1280, height: 720, hint: "16:9" },
  { id: "x-post", label: "X Post", width: 1200, height: 675, hint: "16:9" },
  { id: "ig-square", label: "Instagram Square", width: 1080, height: 1080, hint: "1:1" },
  { id: "ig-portrait", label: "Instagram Portrait", width: 1080, height: 1350, hint: "4:5" },
  { id: "story", label: "Story / Reel", width: 1080, height: 1920, hint: "9:16" },
];

export const MIN_SIDE = 16;
export const MAX_SIDE = 8192;

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}

/** Label for the status bar and title: "YouTube Thumbnail", "Custom" or "Photo". */
export function presetLabel(id: string): string {
  if (id === "photo") return "Photo";
  return presetById(id)?.label ?? "Custom";
}

/** A custom size, clamped to what TekPix can export. */
export function clampSize(w: unknown, h: unknown): [number, number] {
  const c = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(MAX_SIDE, Math.max(MIN_SIDE, n)) : 1080; };
  return [c(w), c(h)];
}

/** Aspect ratios offered by the crop tool. null = free. */
export const CROP_RATIOS: { id: string; label: string; ratio: number | null }[] = [
  { id: "free", label: "Free", ratio: null },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
];
