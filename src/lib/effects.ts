// Pixel effects shared by the live canvas preview (kept free of Fabric so they can be tested).
/** Average each block x block square (same as the Rust pixelate). */
export function pixelateData(img: ImageData, block: number): void {
  const { width: w, height: h, data } = img;
  for (let by = 0; by < h; by += block) {
    for (let bx = 0; bx < w; bx += block) {
      const bw = Math.min(block, w - bx), bh = Math.min(block, h - by);
      let r = 0, g = 0, b = 0;
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) { const i = (y * w + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; }
      const n = bw * bh;
      r = Math.floor(r / n); g = Math.floor(g / n); b = Math.floor(b / n);
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) { const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
    }
  }
}
