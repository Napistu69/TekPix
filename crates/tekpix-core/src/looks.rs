//! Ten built-in colour looks. Each look is a small colour formula of our own, baked into a
//! 17x17x17 3D lookup table (the same idea as a .cube LUT) and applied with trilinear
//! interpolation. Nothing here is copied from another app's presets.
use std::sync::OnceLock;

use image::RgbaImage;
use rayon::prelude::*;

pub struct Look {
    pub id: &'static str,
    pub name: &'static str,
    pub blurb: &'static str,
    f: fn([f32; 3]) -> [f32; 3],
}

const N: usize = 17;

fn luma(c: [f32; 3]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
fn sat(c: [f32; 3], s: f32) -> [f32; 3] {
    let l = luma(c);
    [l + (c[0] - l) * s, l + (c[1] - l) * s, l + (c[2] - l) * s]
}
/// S-curve around mid-grey; k > 0 adds contrast.
fn curve(x: f32, k: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    let s = x * x * (3.0 - 2.0 * x);
    x + (s - x) * k
}
fn each(c: [f32; 3], f: impl Fn(f32) -> f32) -> [f32; 3] {
    [f(c[0]), f(c[1]), f(c[2])]
}
/// Raise the blacks to `lo` and pull the whites down to `hi` (a faded, matte finish).
fn range(x: f32, lo: f32, hi: f32) -> f32 {
    lo + x * (hi - lo)
}
fn mix(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

fn ember_glow(c: [f32; 3]) -> [f32; 3] {
    let c = each(c, |x| curve(x, 0.25));
    let c = [c[0] * 1.07 + 0.035, c[1] * 1.0 + 0.012, c[2] * 0.86];
    sat(c, 1.12)
}
fn jungle_lush(c: [f32; 3]) -> [f32; 3] {
    let c = [c[0] * 0.95, c[1] * 1.08 + 0.02, c[2] * 0.97 + 0.01];
    let c = sat(c, 1.3);
    each(c, |x| curve(x, 0.15))
}
fn crisp_studio(c: [f32; 3]) -> [f32; 3] {
    let c = each(c, |x| curve(x, 0.45));
    let c = each(c, |x| x * 1.03 + 0.01);
    sat(c, 1.08)
}
fn film_warm(c: [f32; 3]) -> [f32; 3] {
    let c = each(c, |x| range(curve(x, 0.2), 0.06, 0.96));
    let c = [c[0] * 1.05 + 0.02, c[1] * 1.01 + 0.01, c[2] * 0.9];
    sat(c, 0.9)
}
fn cool_slate(c: [f32; 3]) -> [f32; 3] {
    let c = sat(c, 0.7);
    let c = [c[0] * 0.95 - 0.01, c[1] * 0.99 + 0.005, c[2] * 1.06 + 0.04];
    each(c, |x| curve(x, 0.2))
}
fn mono_contrast(c: [f32; 3]) -> [f32; 3] {
    let l = curve(curve(luma(c), 0.9), 0.5);
    [l, l, l]
}
fn vintage_fade(c: [f32; 3]) -> [f32; 3] {
    let c = sat(c, 0.65);
    let c = each(c, |x| range(x, 0.12, 0.92));
    [c[0] * 1.03 + 0.01, c[1] * 1.02 + 0.015, c[2] * 0.88 + 0.02]
}
fn golden_hour(c: [f32; 3]) -> [f32; 3] {
    let l = luma(c);
    let c = [c[0] * 1.1 + 0.04, c[1] * 1.03 + 0.02, c[2] * 0.78];
    let c = mix(c, [1.0, 0.8, 0.45], 0.12 * l);
    sat(c, 1.15)
}
fn cinematic_teal(c: [f32; 3]) -> [f32; 3] {
    let l = luma(c);
    let c = each(c, |x| curve(x, 0.3));
    let shadow = (1.0 - l * 2.0).clamp(0.0, 1.0);
    let high = (l * 2.0 - 1.0).clamp(0.0, 1.0);
    let c = mix(c, [0.0, 0.45, 0.5], 0.28 * shadow);
    let c = mix(c, [1.0, 0.68, 0.42], 0.22 * high);
    sat(c, 1.05)
}
fn soft_matte(c: [f32; 3]) -> [f32; 3] {
    let c = each(c, |x| range(curve(x, -0.25), 0.08, 0.95));
    sat(c, 0.85)
}

pub static LOOKS: [Look; 10] = [
    Look { id: "ember-glow", name: "Ember Glow", blurb: "Warm, rich and a little punchy", f: ember_glow },
    Look { id: "jungle-lush", name: "Jungle Lush", blurb: "Deep, vivid greens", f: jungle_lush },
    Look { id: "crisp-studio", name: "Crisp Studio", blurb: "Clean contrast, true colour", f: crisp_studio },
    Look { id: "film-warm", name: "Film Warm", blurb: "Soft blacks and warm film tones", f: film_warm },
    Look { id: "cool-slate", name: "Cool Slate", blurb: "Calm, cool and muted", f: cool_slate },
    Look { id: "mono-contrast", name: "High Contrast B&W", blurb: "Bold black and white", f: mono_contrast },
    Look { id: "vintage-fade", name: "Vintage Fade", blurb: "Faded, washed and nostalgic", f: vintage_fade },
    Look { id: "golden-hour", name: "Golden Hour", blurb: "Late-sun gold", f: golden_hour },
    Look { id: "cinematic-teal", name: "Cinematic Teal", blurb: "Teal shadows, warm highlights", f: cinematic_teal },
    Look { id: "soft-matte", name: "Soft Matte", blurb: "Gentle, low-contrast matte", f: soft_matte },
];

pub fn find(id: &str) -> Option<&'static Look> {
    LOOKS.iter().find(|l| l.id == id)
}

impl Look {
    /// The baked 3D table, built once per look.
    pub fn table(&self) -> &'static [[f32; 3]] {
        static TABLES: OnceLock<Vec<Vec<[f32; 3]>>> = OnceLock::new();
        let all = TABLES.get_or_init(|| LOOKS.iter().map(|l| bake(l.f)).collect());
        let i = LOOKS.iter().position(|l| l.id == self.id).unwrap();
        &all[i]
    }

    /// Write the look as a standard .cube file (for users who want it in other apps).
    pub fn to_cube(&self) -> String {
        let mut s = format!("TITLE \"TekPix {}\"\nLUT_3D_SIZE {N}\n", self.name);
        for c in self.table() {
            s.push_str(&format!("{:.6} {:.6} {:.6}\n", c[0], c[1], c[2]));
        }
        s
    }
}

/// Table order is red fastest, then green, then blue (the .cube convention).
fn bake(f: fn([f32; 3]) -> [f32; 3]) -> Vec<[f32; 3]> {
    let mut t = Vec::with_capacity(N * N * N);
    for b in 0..N {
        for g in 0..N {
            for r in 0..N {
                let s = (N - 1) as f32;
                let o = f([r as f32 / s, g as f32 / s, b as f32 / s]);
                t.push([o[0].clamp(0.0, 1.0), o[1].clamp(0.0, 1.0), o[2].clamp(0.0, 1.0)]);
            }
        }
    }
    t
}

fn sample(t: &[[f32; 3]], c: [f32; 3]) -> [f32; 3] {
    let s = (N - 1) as f32;
    let pos = [c[0] * s, c[1] * s, c[2] * s];
    let i0 = pos.map(|p| (p.floor() as usize).min(N - 2));
    let f = [pos[0] - i0[0] as f32, pos[1] - i0[1] as f32, pos[2] - i0[2] as f32];
    let at = |r: usize, g: usize, b: usize| t[b * N * N + g * N + r];
    let mut out = [0.0f32; 3];
    for (dr, wr) in [(0, 1.0 - f[0]), (1, f[0])] {
        for (dg, wg) in [(0, 1.0 - f[1]), (1, f[1])] {
            for (db, wb) in [(0, 1.0 - f[2]), (1, f[2])] {
                let w = wr * wg * wb;
                if w == 0.0 {
                    continue;
                }
                let v = at(i0[0] + dr, i0[1] + dg, i0[2] + db);
                for k in 0..3 {
                    out[k] += v[k] * w;
                }
            }
        }
    }
    out
}

/// Apply a look at a strength from 0 (off) to 1 (full).
pub fn apply(img: &mut RgbaImage, look: &Look, strength: f32) {
    let k = if strength.is_finite() { strength.clamp(0.0, 1.0) } else { 0.0 };
    if k == 0.0 {
        return;
    }
    let t = look.table();
    img.par_chunks_mut(4).for_each(|p| {
        let c = [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0];
        let o = sample(t, c);
        for i in 0..3 {
            let v = c[i] + (o[i] - c[i]) * k;
            p[i] = (v * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    fn diff(a: &RgbaImage, b: &RgbaImage) -> f64 {
        a.as_raw().iter().zip(b.as_raw()).map(|(x, y)| (*x as f64 - *y as f64).abs()).sum::<f64>() / a.as_raw().len() as f64
    }

    #[test]
    fn ten_distinct_looks() {
        assert_eq!(LOOKS.len(), 10);
        let src = fixtures::gradient(48, 32);
        let outs: Vec<RgbaImage> = LOOKS.iter().map(|l| { let mut i = src.clone(); apply(&mut i, l, 1.0); i }).collect();
        for (i, o) in outs.iter().enumerate() {
            assert!(diff(o, &src) > 2.0, "{} visibly changes the picture", LOOKS[i].name);
            for (j, p) in outs.iter().enumerate().skip(i + 1) {
                assert!(diff(o, p) > 1.5, "{} and {} look different", LOOKS[i].name, LOOKS[j].name);
            }
        }
        let mono = &outs[5];
        assert!(mono.pixels().all(|p| p[0] == p[1] && p[1] == p[2]), "B&W is grey");
        let ids: std::collections::HashSet<_> = LOOKS.iter().map(|l| l.id).collect();
        assert_eq!(ids.len(), 10);
    }

    #[test]
    fn strength_blends_and_zero_is_off() {
        let src = fixtures::gradient(32, 32);
        let l = find("golden-hour").unwrap();
        let mut off = src.clone();
        apply(&mut off, l, 0.0);
        assert_eq!(off, src);
        let (mut half, mut full) = (src.clone(), src.clone());
        apply(&mut half, l, 0.5);
        apply(&mut full, l, 1.0);
        let (dh, df) = (diff(&half, &src), diff(&full, &src));
        assert!(dh > df * 0.35 && dh < df * 0.65, "half strength is about half way ({dh} vs {df})");
        assert!(find("missing").is_none());
    }

    #[test]
    fn tables_are_valid_cube_files() {
        let cube = LOOKS[0].to_cube();
        assert!(cube.starts_with("TITLE \"TekPix Ember Glow\"\nLUT_3D_SIZE 17\n"));
        assert_eq!(cube.lines().count(), 2 + 17 * 17 * 17);
        for l in &LOOKS {
            assert!(l.table().iter().all(|c| c.iter().all(|v| (0.0..=1.0).contains(v))));
        }
    }
}
