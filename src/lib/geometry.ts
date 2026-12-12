// Pure geometry used by the canvas tools (kept apart from Fabric so it can be tested).
export interface Pt { x: number; y: number }
export interface Box { left: number; top: number; width: number; height: number }

/** Outline of a filled arrow from a to b: shaft of width w, head 3.2w wide and 3w long. */
export function arrowPolygon(a: Pt, b: Pt, w: number): Pt[] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return [];
  const ux = dx / len, uy = dy / len;
  const nx = -uy, ny = ux;
  const head = Math.min(len * 0.6, w * 3);
  const hw = w * 1.6, sw = w / 2;
  const bx = b.x - ux * head, by = b.y - uy * head;
  return [
    { x: a.x + nx * sw, y: a.y + ny * sw },
    { x: bx + nx * sw, y: by + ny * sw },
    { x: bx + nx * hw, y: by + ny * hw },
    { x: b.x, y: b.y },
    { x: bx - nx * hw, y: by - ny * hw },
    { x: bx - nx * sw, y: by - ny * sw },
    { x: a.x - nx * sw, y: a.y - ny * sw },
  ];
}

/** A drag from a to b as a box (any direction). With a ratio, the box keeps that shape. */
export function dragBox(a: Pt, b: Pt, ratio: number | null = null): Box {
  let w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  if (ratio) {
    if (w / Math.max(h, 1e-9) > ratio) h = w / ratio; else w = h * ratio;
  }
  return { left: b.x < a.x ? a.x - w : a.x, top: b.y < a.y ? a.y - h : a.y, width: w, height: h };
}

/** Scale that fits (contain) or fills (cover) a w x h picture into a W x H frame. */
export function fitScale(w: number, h: number, W: number, H: number, mode: "contain" | "cover"): number {
  const sx = W / w, sy = H / h;
  return mode === "contain" ? Math.min(sx, sy) : Math.max(sx, sy);
}

/** The biggest box of the given shape centred inside W x H. */
export function centredBox(W: number, H: number, ratio: number | null): Box {
  if (!ratio) return { left: 0, top: 0, width: W, height: H };
  let w = W, h = W / ratio;
  if (h > H) { h = H; w = H * ratio; }
  return { left: (W - w) / 2, top: (H - h) / 2, width: w, height: h };
}

/** Clip a box to 0..W x 0..H; null when nothing is left. */
export function clipBox(b: Box, W: number, H: number): Box | null {
  const l = Math.max(0, b.left), t = Math.max(0, b.top);
  const r = Math.min(W, b.left + b.width), btm = Math.min(H, b.top + b.height);
  return r > l && btm > t ? { left: l, top: t, width: r - l, height: btm - t } : null;
}

/** Zoom steps for + and -. */
export const ZOOMS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export function nextZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOMS.find((s) => s > z + 1e-6) ?? ZOOMS[ZOOMS.length - 1];
  return [...ZOOMS].reverse().find((s) => s < z - 1e-6) ?? ZOOMS[0];
}

/** The next number for a step badge: one more than the biggest so far. */
export function nextStep(existing: number[]): number {
  return existing.length ? Math.max(...existing.filter((n) => Number.isFinite(n)), 0) + 1 : 1;
}
