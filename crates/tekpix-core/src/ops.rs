//! Geometry: crop, quarter turns, flips, straighten (any angle, zoomed to fill so no empty
//! corners appear), and high-quality resize (Lanczos3). Plus the per-photo pipeline that
//! chains them with the light and colour settings.
use image::imageops::{self, FilterType};
use image::{Rgba, RgbaImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::adjust::{self, Adjustments};
use crate::looks;

/// A crop as fractions (0..1) of the photo after turning and straightening.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct CropRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Everything done to one photo, in order: turn, flip, straighten, crop, resize, light and
/// colour, look. The original pixels are never changed; this is re-applied from them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Pipeline {
    /// Quarter turns clockwise (0-3).
    pub rotate: i32,
    pub flip_h: bool,
    pub flip_v: bool,
    /// Degrees, -45 to 45.
    pub straighten: f32,
    pub crop: Option<CropRect>,
    pub adjust: Adjustments,
    /// One of looks::LOOKS ids, or None.
    pub look: Option<String>,
    /// 0 to 100.
    pub look_strength: f32,
}

impl Default for Pipeline {
    fn default() -> Self {
        Pipeline { rotate: 0, flip_h: false, flip_v: false, straighten: 0.0, crop: None, adjust: Adjustments::default(), look: None, look_strength: 100.0 }
    }
}

impl Pipeline {
    /// Clamp every value into range and drop unknown looks.
    pub fn normalized(mut self) -> Pipeline {
        self.rotate = self.rotate.rem_euclid(4);
        self.straighten = if self.straighten.is_finite() { self.straighten.clamp(-45.0, 45.0) } else { 0.0 };
        self.crop = self.crop.and_then(|c| {
            let ok = [c.x, c.y, c.w, c.h].iter().all(|v| v.is_finite());
            if !ok {
                return None;
            }
            let x = c.x.clamp(0.0, 1.0);
            let y = c.y.clamp(0.0, 1.0);
            let w = c.w.clamp(0.0, 1.0 - x);
            let h = c.h.clamp(0.0, 1.0 - y);
            (w > 0.0 && h > 0.0 && (w < 1.0 || h < 1.0)).then_some(CropRect { x, y, w, h })
        });
        self.adjust = self.adjust.normalized();
        self.look = self.look.filter(|l| looks::find(l).is_some());
        self.look_strength = if self.look_strength.is_finite() { self.look_strength.clamp(0.0, 100.0) } else { 100.0 };
        self
    }

    /// Size after turning and cropping (before any resize).
    pub fn output_size(&self, w: u32, h: u32) -> (u32, u32) {
        let (w, h) = if self.rotate % 2 == 1 { (h, w) } else { (w, h) };
        match self.crop {
            Some(c) => (((c.w * w as f64).round() as u32).max(1), ((c.h * h as f64).round() as u32).max(1)),
            None => (w, h),
        }
    }
}

pub fn crop(img: &RgbaImage, x: u32, y: u32, w: u32, h: u32) -> Result<RgbaImage, String> {
    if w == 0 || h == 0 || x >= img.width() || y >= img.height() {
        return Err("The crop area is outside the picture.".into());
    }
    let w = w.min(img.width() - x);
    let h = h.min(img.height() - y);
    Ok(imageops::crop_imm(img, x, y, w, h).to_image())
}

pub fn crop_fraction(img: &RgbaImage, c: CropRect) -> RgbaImage {
    let (w, h) = (img.width() as f64, img.height() as f64);
    let x = (c.x * w).round().clamp(0.0, w - 1.0) as u32;
    let y = (c.y * h).round().clamp(0.0, h - 1.0) as u32;
    let cw = ((c.w * w).round() as u32).max(1);
    let ch = ((c.h * h).round() as u32).max(1);
    crop(img, x, y, cw, ch).unwrap_or_else(|_| img.clone())
}

pub fn rotate_quarter(img: &RgbaImage, turns: i32) -> RgbaImage {
    match turns.rem_euclid(4) {
        1 => imageops::rotate90(img),
        2 => imageops::rotate180(img),
        3 => imageops::rotate270(img),
        _ => img.clone(),
    }
}

pub fn flip(img: &RgbaImage, horizontal: bool, vertical: bool) -> RgbaImage {
    let mut out = img.clone();
    if horizontal {
        imageops::flip_horizontal_in_place(&mut out);
    }
    if vertical {
        imageops::flip_vertical_in_place(&mut out);
    }
    out
}

/// How much a straightened picture must be enlarged so its rotated edges cover the frame.
pub fn straighten_zoom(w: u32, h: u32, degrees: f32) -> f64 {
    let t = (degrees as f64).to_radians();
    let (c, s) = (t.cos().abs(), t.sin().abs());
    let (w, h) = (w as f64, h as f64);
    ((w * c + h * s) / w).max((w * s + h * c) / h)
}

/// Rotate by any angle around the centre, zoomed so the frame stays full (same size out).
pub fn straighten(img: &RgbaImage, degrees: f32) -> RgbaImage {
    if degrees.abs() < 0.01 {
        return img.clone();
    }
    let (w, h) = img.dimensions();
    let zoom = straighten_zoom(w, h, degrees);
    let t = (degrees as f64).to_radians();
    let (cos, sin) = (t.cos(), t.sin());
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
    let mut out = RgbaImage::new(w, h);
    out.par_chunks_mut(w as usize * 4).enumerate().for_each(|(y, row)| {
        for x in 0..w as usize {
            let dx = x as f64 + 0.5 - cx;
            let dy = y as f64 + 0.5 - cy;
            let sx = (dx * cos + dy * sin) / zoom + cx - 0.5;
            let sy = (-dx * sin + dy * cos) / zoom + cy - 0.5;
            let p = bilinear(img, sx, sy);
            row[x * 4..x * 4 + 4].copy_from_slice(&p);
        }
    });
    out
}

fn bilinear(img: &RgbaImage, x: f64, y: f64) -> [u8; 4] {
    let (w, h) = (img.width() as i64, img.height() as i64);
    let x = x.clamp(0.0, (w - 1) as f64);
    let y = y.clamp(0.0, (h - 1) as f64);
    let (x0, y0) = (x.floor() as i64, y.floor() as i64);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (fx, fy) = (x - x0 as f64, y - y0 as f64);
    let g = |xx: i64, yy: i64| img.get_pixel(xx as u32, yy as u32).0;
    let (a, b, c, d) = (g(x0, y0), g(x1, y0), g(x0, y1), g(x1, y1));
    let mut o = [0u8; 4];
    for i in 0..4 {
        let top = a[i] as f64 * (1.0 - fx) + b[i] as f64 * fx;
        let bot = c[i] as f64 * (1.0 - fx) + d[i] as f64 * fx;
        o[i] = (top * (1.0 - fy) + bot * fy).round().clamp(0.0, 255.0) as u8;
    }
    o
}

/// Lanczos3 resize. Colour is weighted by alpha so transparent edges do not go dark.
pub fn resize(img: &RgbaImage, w: u32, h: u32) -> RgbaImage {
    let (w, h) = (w.max(1), h.max(1));
    if img.dimensions() == (w, h) {
        return img.clone();
    }
    let opaque = img.pixels().all(|p| p[3] == 255);
    if opaque {
        return imageops::resize(img, w, h, FilterType::Lanczos3);
    }
    let mut pre = img.clone();
    for p in pre.pixels_mut() {
        let a = p[3] as u32;
        for c in 0..3 {
            p[c] = ((p[c] as u32 * a + 127) / 255) as u8;
        }
    }
    let mut out = imageops::resize(&pre, w, h, FilterType::Lanczos3);
    for p in out.pixels_mut() {
        let a = p[3] as u32;
        if a > 0 && a < 255 {
            for c in 0..3 {
                p[c] = ((p[c] as u32 * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    out
}

/// Largest size inside max_side x max_side with the same shape (never enlarges).
pub fn fit_within(w: u32, h: u32, max_side: u32) -> (u32, u32) {
    let m = w.max(h);
    if m <= max_side || max_side == 0 {
        return (w, h);
    }
    let s = max_side as f64 / m as f64;
    (((w as f64 * s).round() as u32).max(1), ((h as f64 * s).round() as u32).max(1))
}

/// Run a pipeline. `size` asks for an exact output size (used at export so the photo is drawn
/// 1:1); `max_side` caps the size for quick previews.
pub fn render(src: &RgbaImage, p: &Pipeline, size: Option<(u32, u32)>, max_side: Option<u32>) -> RgbaImage {
    let mut img = rotate_quarter(src, p.rotate);
    if p.flip_h || p.flip_v {
        img = flip(&img, p.flip_h, p.flip_v);
    }
    if p.straighten.abs() >= 0.01 {
        img = straighten(&img, p.straighten);
    }
    if let Some(c) = p.crop {
        img = crop_fraction(&img, c);
    }
    let target = match (size, max_side) {
        (Some((w, h)), _) if w > 0 && h > 0 => Some((w.min(crate::decode::MAX_SIDE), h.min(crate::decode::MAX_SIDE))),
        (_, Some(m)) => Some(fit_within(img.width(), img.height(), m)),
        _ => None,
    };
    if let Some((w, h)) = target {
        img = resize(&img, w, h);
    }
    adjust::apply(&mut img, &p.adjust);
    if let Some(l) = p.look.as_deref().and_then(looks::find) {
        looks::apply(&mut img, l, p.look_strength / 100.0);
    }
    adjust::apply_detail(&mut img, &p.adjust);
    img
}

pub fn solid(w: u32, h: u32, c: [u8; 4]) -> RgbaImage {
    RgbaImage::from_pixel(w, h, Rgba(c))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    #[test]
    fn crop_takes_the_exact_area_and_rejects_outside() {
        let img = fixtures::gradient(40, 30);
        let c = crop(&img, 10, 5, 20, 10).unwrap();
        assert_eq!(c.dimensions(), (20, 10));
        assert_eq!(c.get_pixel(0, 0), img.get_pixel(10, 5));
        assert_eq!(crop(&img, 30, 20, 100, 100).unwrap().dimensions(), (10, 10), "clamped to the edge");
        assert!(crop(&img, 50, 0, 5, 5).is_err());
        let f = crop_fraction(&img, CropRect { x: 0.5, y: 0.0, w: 0.5, h: 0.5 });
        assert_eq!(f.dimensions(), (20, 15));
    }

    #[test]
    fn quarter_turns_and_flips_move_pixels_where_expected() {
        let img = fixtures::halves(4, 2); // left red, right blue
        let r = rotate_quarter(&img, 1);
        assert_eq!(r.dimensions(), (2, 4));
        assert_eq!(r.get_pixel(0, 0)[0], 255, "after a clockwise turn the red half is on top");
        assert_eq!(rotate_quarter(&img, 4), img);
        assert_eq!(rotate_quarter(&rotate_quarter(&img, 1), 3), img);
        let f = flip(&img, true, false);
        assert_eq!(f.get_pixel(0, 0)[2], 255, "mirrored: blue on the left");
    }

    #[test]
    fn straighten_fills_the_frame_with_no_empty_corners() {
        let img = fixtures::gradient(120, 80);
        for deg in [-45.0f32, -7.5, 3.0, 12.0, 45.0] {
            let s = straighten(&img, deg);
            assert_eq!(s.dimensions(), (120, 80));
            for (x, y) in [(0, 0), (119, 0), (0, 79), (119, 79)] {
                assert_eq!(s.get_pixel(x, y)[3], 255, "corner ({x},{y}) at {deg} degrees is filled");
            }
        }
        assert!(straighten_zoom(100, 100, 0.0) - 1.0 < 1e-9);
        assert!(straighten_zoom(100, 100, 45.0) > 1.41);
        assert_ne!(straighten(&img, 5.0), img);
    }

    #[test]
    fn lanczos_resize_hits_the_size_and_keeps_colour() {
        let img = solid(300, 200, [200, 40, 30, 255]);
        let r = resize(&img, 64, 43);
        assert_eq!(r.dimensions(), (64, 43));
        let p = r.get_pixel(30, 20).0;
        assert!((p[0] as i32 - 200).abs() <= 1 && (p[1] as i32 - 40).abs() <= 1);
        // A transparent picture with a coloured edge must not grow a dark fringe.
        let mut t = RgbaImage::new(40, 40);
        for y in 10..30 { for x in 10..30 { t.put_pixel(x, y, Rgba([255, 255, 255, 255])); } }
        let small = resize(&t, 13, 13);
        assert!(small.pixels().filter(|p| p[3] > 20).all(|p| p[0] > 200), "no dark halo");
        assert_eq!(fit_within(4000, 3000, 1000), (1000, 750));
        assert_eq!(fit_within(400, 300, 1000), (400, 300));
    }

    #[test]
    fn pipeline_chains_steps_and_normalises_values() {
        let src = fixtures::gradient(200, 100);
        let p = Pipeline { rotate: 5, straighten: 99.0, look: Some("nope".into()), look_strength: -3.0, crop: Some(CropRect { x: -1.0, y: 0.0, w: 0.5, h: 2.0 }), ..Default::default() }.normalized();
        assert_eq!((p.rotate, p.straighten, p.look.clone(), p.look_strength), (1, 45.0, None, 0.0));
        assert_eq!(p.crop, Some(CropRect { x: 0.0, y: 0.0, w: 0.5, h: 1.0 }));
        assert_eq!(p.output_size(200, 100), (50, 200));
        assert_eq!(render(&src, &p, None, None).dimensions(), (50, 200));
        assert_eq!(render(&src, &Pipeline::default(), None, Some(50)).dimensions(), (50, 25));
        assert_eq!(render(&src, &Pipeline::default(), Some((64, 64)), None).dimensions(), (64, 64));
        assert_eq!(render(&src, &Pipeline::default(), None, None), src, "default pipeline changes nothing");
        let j: Pipeline = serde_json::from_str(r#"{"rotate":2,"flipH":true,"look":"ember-glow","lookStrength":50,"adjust":{"brightness":10}}"#).unwrap();
        assert_eq!(j.clone().normalized().look.as_deref(), Some("ember-glow"));
        assert_ne!(render(&src, &j.normalized(), None, None), rotate_quarter(&src, 2));
    }
}
