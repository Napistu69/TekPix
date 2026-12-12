//! Light and colour: brightness, contrast, saturation, temperature, sharpen and vignette.
//! Each slider runs -100 to 100 (sharpen and vignette 0 to 100); 0 means "leave alone".
use image::RgbaImage;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Adjustments {
    pub brightness: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub temperature: f32,
    pub sharpen: f32,
    pub vignette: f32,
}

fn clampf(v: f32, lo: f32, hi: f32) -> f32 {
    if v.is_finite() { v.clamp(lo, hi) } else { 0.0 }
}

impl Adjustments {
    pub fn normalized(self) -> Adjustments {
        Adjustments {
            brightness: clampf(self.brightness, -100.0, 100.0),
            contrast: clampf(self.contrast, -100.0, 100.0),
            saturation: clampf(self.saturation, -100.0, 100.0),
            temperature: clampf(self.temperature, -100.0, 100.0),
            sharpen: clampf(self.sharpen, 0.0, 100.0),
            vignette: clampf(self.vignette, 0.0, 100.0),
        }
    }

    fn tone_is_identity(&self) -> bool {
        self.brightness == 0.0 && self.contrast == 0.0 && self.saturation == 0.0 && self.temperature == 0.0
    }
}

/// One 256-entry table per channel for brightness, contrast and temperature.
fn tone_tables(a: &Adjustments) -> [[u8; 256]; 3] {
    let b = a.brightness / 100.0;
    let c = a.contrast / 100.0;
    let factor = if c >= 0.0 { 1.0 + c * 1.2 } else { 1.0 + c * 0.85 };
    let t = a.temperature / 100.0;
    let shift = [t * 28.0, t * 6.0, -t * 28.0];
    let mut out = [[0u8; 256]; 3];
    for (ch, table) in out.iter_mut().enumerate() {
        for (i, v) in table.iter_mut().enumerate() {
            let mut x = i as f32;
            x = if b >= 0.0 { x + (255.0 - x) * b * 0.6 } else { x * (1.0 + b * 0.6) };
            x = (x - 127.5) * factor + 127.5;
            x += shift[ch];
            *v = x.round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

/// Brightness, contrast, temperature, saturation and vignette (sharpen comes later, after looks).
pub fn apply(img: &mut RgbaImage, a: &Adjustments) {
    let a = a.normalized();
    let (w, h) = img.dimensions();
    if !a.tone_is_identity() {
        let tables = tone_tables(&a);
        let s = 1.0 + a.saturation / 100.0;
        img.par_chunks_mut(4).for_each(|p| {
            let mut r = tables[0][p[0] as usize] as f32;
            let mut g = tables[1][p[1] as usize] as f32;
            let mut b = tables[2][p[2] as usize] as f32;
            if s != 1.0 {
                let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                r = l + (r - l) * s;
                g = l + (g - l) * s;
                b = l + (b - l) * s;
            }
            p[0] = r.round().clamp(0.0, 255.0) as u8;
            p[1] = g.round().clamp(0.0, 255.0) as u8;
            p[2] = b.round().clamp(0.0, 255.0) as u8;
        });
    }
    if a.vignette > 0.0 {
        let k = a.vignette / 100.0 * 0.8;
        let (cx, cy) = (w as f32 / 2.0, h as f32 / 2.0);
        let r = (cx * cx + cy * cy).sqrt().max(1.0);
        img.par_chunks_mut(w as usize * 4).enumerate().for_each(|(y, row)| {
            for x in 0..w as usize {
                let dx = x as f32 + 0.5 - cx;
                let dy = y as f32 + 0.5 - cy;
                let d = ((dx * dx + dy * dy).sqrt() / r).min(1.0);
                let t = ((d - 0.35) / 0.65).clamp(0.0, 1.0);
                let f = 1.0 - k * t * t * (3.0 - 2.0 * t);
                for c in 0..3 {
                    let i = x * 4 + c;
                    row[i] = (row[i] as f32 * f).round() as u8;
                }
            }
        });
    }
}

/// Sharpen (unsharp mask). Runs last so it crisps the final colours.
pub fn apply_detail(img: &mut RgbaImage, a: &Adjustments) {
    let amount = clampf(a.sharpen, 0.0, 100.0) / 100.0 * 1.6;
    if amount <= 0.0 || img.width() < 3 || img.height() < 3 {
        return;
    }
    let blurred = image::imageops::blur(img, 1.2);
    img.par_chunks_mut(4).zip(blurred.par_chunks(4)).for_each(|(p, b)| {
        for c in 0..3 {
            let v = p[c] as f32 + (p[c] as f32 - b[c] as f32) * amount;
            p[c] = v.round().clamp(0.0, 255.0) as u8;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    fn mean(img: &RgbaImage, c: usize) -> f64 {
        img.pixels().map(|p| p[c] as f64).sum::<f64>() / (img.width() * img.height()) as f64
    }

    fn spread(img: &RgbaImage) -> f64 {
        let m = mean(img, 1);
        (img.pixels().map(|p| (p[1] as f64 - m).powi(2)).sum::<f64>() / (img.width() * img.height()) as f64).sqrt()
    }

    #[test]
    fn zero_settings_change_nothing() {
        let src = fixtures::gradient(64, 48);
        let mut img = src.clone();
        apply(&mut img, &Adjustments::default());
        apply_detail(&mut img, &Adjustments::default());
        assert_eq!(img, src);
    }

    #[test]
    fn each_slider_moves_the_picture_the_right_way() {
        let src = fixtures::gradient(64, 48);
        let run = |a: Adjustments| { let mut i = src.clone(); apply(&mut i, &a); apply_detail(&mut i, &a); i };
        let base = mean(&src, 1);
        assert!(mean(&run(Adjustments { brightness: 50.0, ..Default::default() }), 1) > base + 20.0);
        assert!(mean(&run(Adjustments { brightness: -50.0, ..Default::default() }), 1) < base - 20.0);
        assert!(spread(&run(Adjustments { contrast: 60.0, ..Default::default() })) > spread(&src) * 1.3);
        assert!(spread(&run(Adjustments { contrast: -60.0, ..Default::default() })) < spread(&src) * 0.7);
        let warm = run(Adjustments { temperature: 80.0, ..Default::default() });
        assert!(mean(&warm, 0) > mean(&src, 0) + 10.0 && mean(&warm, 2) < mean(&src, 2) - 10.0);
        let grey = run(Adjustments { saturation: -100.0, ..Default::default() });
        assert!(grey.pixels().all(|p| (p[0] as i32 - p[1] as i32).abs() <= 1 && (p[1] as i32 - p[2] as i32).abs() <= 1), "saturation -100 is greyscale");
        let vig = run(Adjustments { vignette: 100.0, ..Default::default() });
        assert!(vig.get_pixel(0, 0)[1] < src.get_pixel(0, 0)[1] || src.get_pixel(0, 0)[1] == 0);
        assert_eq!(vig.get_pixel(32, 24), src.get_pixel(32, 24), "the centre is untouched");
        assert_ne!(run(Adjustments { sharpen: 80.0, ..Default::default() }), src);
        let n = Adjustments { brightness: 900.0, sharpen: -5.0, vignette: f32::NAN, ..Default::default() }.normalized();
        assert_eq!((n.brightness, n.sharpen, n.vignette), (100.0, 0.0, 0.0));
    }
}
