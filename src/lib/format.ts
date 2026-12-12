import type { Format, MetaSummary } from "./types";

export const FORMATS: { id: Format; label: string; lossy: boolean; ext: string; note: string }[] = [
  { id: "png", label: "PNG", lossy: false, ext: "png", note: "Lossless, keeps transparency" },
  { id: "jpg", label: "JPG", lossy: true, ext: "jpg", note: "Small photos, no transparency" },
  { id: "webp", label: "WebP", lossy: true, ext: "webp", note: "Small, keeps transparency (100 = lossless)" },
  { id: "avif", label: "AVIF", lossy: true, ext: "avif", note: "Smallest, slower to save" },
];

export function formatInfo(f: Format) {
  return FORMATS.find((x) => x.id === f) ?? FORMATS[0];
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 KB";
  if (n >= 1024 * 1024) return (n / 1048576).toFixed(1) + " MB";
  return Math.ceil(n / 1024) + " KB";
}

/** "My Thumb.png" from a title and a format; strips characters Windows does not allow. */
export function fileNameFor(title: string, f: Format): string {
  const base = title.replace(/\.(tekpix|png|jpe?g|webp|avif|bmp|gif)$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim() || "TekPix";
  return base.slice(0, 80) + "." + formatInfo(f).ext;
}

/** Make sure a chosen save path ends in the right extension. */
export function withExtension(path: string, f: Format): string {
  const ext = formatInfo(f).ext;
  const exts = f === "jpg" ? ["jpg", "jpeg"] : [ext];
  return exts.some((e) => path.toLowerCase().endsWith("." + e)) ? path : path + "." + ext;
}

/** What the original photos carried that the export leaves behind. */
export function removedReport(metas: MetaSummary[]): string {
  const withData = metas.filter((m) => m.exifFields > 0);
  if (!withData.length) return "";
  const fields = withData.reduce((n, m) => n + m.exifFields, 0);
  const parts: string[] = [];
  if (withData.some((m) => m.gps)) parts.push("GPS location");
  const cams = [...new Set(withData.map((m) => m.camera).filter((c): c is string => !!c))];
  if (cams.length) parts.push("camera (" + cams.join(", ") + ")");
  if (withData.some((m) => m.taken)) parts.push("date taken");
  return "Removed: " + parts.concat([fields + " EXIF field" + (fields === 1 ? "" : "s") + " in all"]).join(", ") + ".";
}

/** Base64 for any bytes (btoa only takes Latin-1, so go through UTF-8 bytes). */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function jsonHeader(v: unknown): string {
  return toBase64(new TextEncoder().encode(JSON.stringify(v)));
}

/** width/height header + RGBA, the layout pack_rgba/unpack_rgba use in Rust. */
export function packBitmap(b: { width: number; height: number; rgba: Uint8ClampedArray }): Uint8Array {
  const out = new Uint8Array(8 + b.rgba.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, b.width, true);
  v.setUint32(4, b.height, true);
  out.set(b.rgba, 8);
  return out;
}
export function unpackBitmap(buf: ArrayBuffer | Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray } {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const width = v.getUint32(0, true), height = v.getUint32(4, true);
  if (u.byteLength !== 8 + width * height * 4) throw new Error("Picture data is the wrong size.");
  return { width, height, rgba: new Uint8ClampedArray(u.buffer, u.byteOffset + 8, width * height * 4) };
}
