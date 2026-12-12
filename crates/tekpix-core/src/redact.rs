//! Hiding things in screenshots. Regions are burned into the final pixels before encoding,
//! so the exported file never holds what was underneath:
//!   * Redact: a solid box. The covered pixels are replaced outright. Irreversible.
//!   * Pixelate: big blocks of averaged colour. The fine detail is gone.
//!   * Soft blur: a strong blur. Looks nice, but blur alone can sometimes be partly undone,
//!     so the window labels it "soft" and recommends Redact for anything secret.
use image::{Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RegionKind {
    Blur,
    Pixelate,
    Redact,
}

/// A rectangle in final-picture pixels.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Region {
    pub kind: RegionKind,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Blur radius or pixel-block size in pixels (0 = pick automatically from the box size).
    #[serde(default)]
    pub strength: f64,
    /// Redact fill colour as #rrggbb (default black).
    #[serde(default)]
    pub color: Option<String>,
}

fn bounds(r: &Region, w: u32, h: u32) -> Option<(u32, u32, u32, u32)> {
    if ![r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) {
        return None;
    }
    let x0 = r.x.floor().clamp(0.0, w as f64) as u32;
    let y0 = r.y.floor().clamp(0.0, h as f64) as u32;
    let x1 = (r.x + r.w).ceil().clamp(0.0, w as f64) as u32;
    let y1 = (r.y + r.h).ceil().clamp(0.0, h as f64) as u32;
    (x1 > x0 && y1 > y0).then_some((x0, y0, x1 - x0, y1 - y0))
}

pub fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let s = s.trim().strip_prefix('#')?;
    if s.len() != 6 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let v = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok();
    Some([v(0)?, v(2)?, v(4)?])
}

/// Burn every region into `img`. Returns how many were applied.
pub fn apply_regions(img: &mut RgbaImage, regions: &[Region]) -> usize {
    let mut n = 0;
    // Blur and pixelate first, solid redaction last, so a redact box always wins.
    let mut order: Vec<&Region> = regions.iter().collect();
    order.sort_by_key(|r| matches!(r.kind, RegionKind::Redact));
    for r in order {
        let Some((x, y, w, h)) = bounds(r, img.width(), img.height()) else { continue };
        match r.kind {
            RegionKind::Redact => {
                let c = r.color.as_deref().and_then(parse_hex).unwrap_or([0, 0, 0]);
                for yy in y..y + h {
                    for xx in x..x + w {
                        img.put_pixel(xx, yy, Rgba([c[0], c[1], c[2], 255]));
                    }
                }
            }
            RegionKind::Pixelate => {
                let auto = (w.min(h) as f64 / 8.0).max(10.0);
                let block = if r.strength >= 2.0 { r.strength } else { auto }.min(512.0) as u32;
                pixelate(img, x, y, w, h, block.max(2));
            }
            RegionKind::Blur => {
                let auto = (w.min(h) as f64 / 6.0).max(8.0);
                let sigma = if r.strength >= 1.0 { r.strength } else { auto }.min(200.0) as f32;
                blur(img, x, y, w, h, sigma);
            }
        }
        n += 1;
    }
    n
}

fn pixelate(img: &mut RgbaImage, x: u32, y: u32, w: u32, h: u32, block: u32) {
    let mut by = y;
    while by < y + h {
        let bh = block.min(y + h - by);
        let mut bx = x;
        while bx < x + w {
            let bw = block.min(x + w - bx);
            let mut sum = [0u64; 4];
            for yy in by..by + bh {
                for xx in bx..bx + bw {
                    let p = img.get_pixel(xx, yy).0;
                    for c in 0..4 {
                        sum[c] += p[c] as u64;
                    }
                }
            }
            let n = (bw * bh) as u64;
            let avg = Rgba([(sum[0] / n) as u8, (sum[1] / n) as u8, (sum[2] / n) as u8, 255]);
            for yy in by..by + bh {
                for xx in bx..bx + bw {
                    img.put_pixel(xx, yy, avg);
                }
            }
            bx += bw;
        }
        by += bh;
    }
}

fn blur(img: &mut RgbaImage, x: u32, y: u32, w: u32, h: u32, sigma: f32) {
    // Blur a padded copy so the edges blend, then copy back only the box.
    let pad = (sigma * 2.0).ceil() as u32;
    let px = x.saturating_sub(pad);
    let py = y.saturating_sub(pad);
    let pw = (x + w + pad).min(img.width()) - px;
    let ph = (y + h + pad).min(img.height()) - py;
    let mut sub = image::imageops::crop_imm(img, px, py, pw, ph).to_image();
    for p in sub.pixels_mut() {
        p[3] = 255;
    }
    let blurred = image::imageops::fast_blur(&sub, sigma);
    for yy in y..y + h {
        for xx in x..x + w {
            img.put_pixel(xx, yy, *blurred.get_pixel(xx - px, yy - py));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    fn region(kind: RegionKind, x: f64, y: f64, w: f64, h: f64) -> Region {
        Region { kind, x, y, w, h, strength: 0.0, color: None }
    }

    #[test]
    fn redact_destroys_the_pixels_underneath() {
        let src = fixtures::secret_text(160, 60);
        let mut out = src.clone();
        assert_eq!(apply_regions(&mut out, &[region(RegionKind::Redact, 10.0, 10.0, 100.0, 30.0)]), 1);
        for y in 10..40 {
            for x in 10..110 {
                assert_eq!(out.get_pixel(x, y).0, [0, 0, 0, 255]);
            }
        }
        // Nothing of the original survives inside the box: every pixel there is the same.
        let inside: std::collections::HashSet<[u8; 4]> = (10..40).flat_map(|y| (10..110).map(move |x| (x, y))).map(|(x, y)| out.get_pixel(x, y).0).collect();
        assert_eq!(inside.len(), 1);
        assert_eq!(out.get_pixel(130, 50), src.get_pixel(130, 50), "outside the box is untouched");
        let mut red = src.clone();
        apply_regions(&mut red, &[Region { color: Some("#ff0000".into()), ..region(RegionKind::Redact, 0.0, 0.0, 5.0, 5.0) }]);
        assert_eq!(red.get_pixel(2, 2).0, [255, 0, 0, 255]);
    }

    #[test]
    fn pixelate_and_blur_remove_detail_inside_only() {
        let src = fixtures::secret_text(160, 60);
        let mut px = src.clone();
        apply_regions(&mut px, &[Region { strength: 12.0, ..region(RegionKind::Pixelate, 0.0, 0.0, 120.0, 48.0) }]);
        let block: std::collections::HashSet<[u8; 4]> = (0..12).flat_map(|y| (0..12).map(move |x| (x, y))).map(|(x, y)| px.get_pixel(x, y).0).collect();
        assert_eq!(block.len(), 1, "each 12px block is one colour");
        assert_ne!(px, src);
        let mut bl = src.clone();
        apply_regions(&mut bl, &[region(RegionKind::Blur, 10.0, 10.0, 100.0, 30.0)]);
        assert_ne!(bl, src);
        assert_eq!(bl.get_pixel(150, 55), src.get_pixel(150, 55));
    }

    #[test]
    fn odd_regions_are_clipped_or_skipped() {
        let mut img = fixtures::gradient(20, 20);
        let n = apply_regions(&mut img, &[region(RegionKind::Redact, -10.0, -10.0, 15.0, 15.0), region(RegionKind::Blur, 50.0, 50.0, 5.0, 5.0), region(RegionKind::Pixelate, f64::NAN, 0.0, 5.0, 5.0)]);
        assert_eq!(n, 1);
        assert_eq!(img.get_pixel(0, 0).0, [0, 0, 0, 255]);
        assert_eq!(parse_hex("#00FF7f"), Some([0, 255, 127]));
        assert_eq!(parse_hex("green"), None);
        let r: Region = serde_json::from_str(r#"{"kind":"redact","x":1,"y":2,"w":3,"h":4}"#).unwrap();
        assert_eq!(r.kind, RegionKind::Redact);
    }
}
