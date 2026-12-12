//! Export. Every file is built fresh from raw pixels, so no EXIF, GPS, XMP, IPTC, comment or
//! thumbnail from the original can ride along. PNG is written with the best lossless compression (pure Rust); JPG,
//! WebP and AVIF take a quality setting; Target Size searches for the best quality that fits.
use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, ImageEncoder, RgbaImage};
use rgb::FromSlice;
use serde::{Deserialize, Serialize};

use crate::redact::parse_hex;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    #[default]
    Png,
    Jpg,
    Webp,
    Avif,
}

impl Format {
    pub const ALL: [Format; 4] = [Format::Png, Format::Jpg, Format::Webp, Format::Avif];
    pub fn ext(self) -> &'static str {
        match self { Format::Png => "png", Format::Jpg => "jpg", Format::Webp => "webp", Format::Avif => "avif" }
    }
    pub fn label(self) -> &'static str {
        match self { Format::Png => "PNG", Format::Jpg => "JPG", Format::Webp => "WebP", Format::Avif => "AVIF" }
    }
    pub fn lossy(self) -> bool {
        self != Format::Png
    }
    pub fn parse(s: &str) -> Option<Format> {
        match s.trim().to_ascii_lowercase().as_str() {
            "png" => Some(Format::Png),
            "jpg" | "jpeg" => Some(Format::Jpg),
            "webp" => Some(Format::Webp),
            "avif" => Some(Format::Avif),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportOptions {
    pub format: Format,
    /// 1-100. For WebP, 100 means lossless.
    pub quality: u8,
    /// AVIF encoder speed, 1 (smallest, slow) to 10 (fastest).
    pub avif_speed: u8,
    /// JPG has no transparency; see-through areas are filled with this colour.
    pub background: String,
    /// When set (in KB), search for the highest quality that fits.
    pub target_kb: Option<u32>,
}

impl Default for ExportOptions {
    fn default() -> Self {
        ExportOptions { format: Format::Png, quality: 85, avif_speed: 6, background: "#ffffff".into(), target_kb: None }
    }
}

impl ExportOptions {
    pub fn normalized(mut self) -> Self {
        self.quality = self.quality.clamp(1, 100);
        self.avif_speed = self.avif_speed.clamp(1, 10);
        if parse_hex(&self.background).is_none() {
            self.background = "#ffffff".into();
        }
        self.target_kb = self.target_kb.filter(|k| *k > 0).map(|k| k.min(1_000_000));
        self
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Encoded {
    #[serde(skip)]
    pub bytes: Vec<u8>,
    pub size: usize,
    pub quality: u8,
    pub format: Format,
    /// False only in Target Size mode when even the lowest quality is too big.
    pub fits: bool,
    pub message: String,
}

fn is_opaque(img: &RgbaImage) -> bool {
    img.pixels().all(|p| p[3] == 255)
}

/// Blend onto a solid colour and drop alpha (for JPG).
pub fn flatten(img: &RgbaImage, bg: [u8; 3]) -> Vec<u8> {
    let mut out = Vec::with_capacity(img.width() as usize * img.height() as usize * 3);
    for p in img.pixels() {
        let a = p[3] as u32;
        for c in 0..3 {
            out.push(((p[c] as u32 * a + bg[c] as u32 * (255 - a) + 127) / 255) as u8);
        }
    }
    out
}

fn rgb_bytes(img: &RgbaImage) -> Vec<u8> {
    img.pixels().flat_map(|p| [p[0], p[1], p[2]]).collect()
}

pub fn encode_png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    let (w, h) = img.dimensions();
    let (data, ct) = if is_opaque(img) { (rgb_bytes(img), ExtendedColorType::Rgb8) } else { (img.as_raw().clone(), ExtendedColorType::Rgba8) };
    let mut out = Vec::new();
    PngEncoder::new_with_quality(&mut out, CompressionType::Best, FilterType::Adaptive)
        .write_image(&data, w, h, ct)
        .map_err(|e| format!("PNG: {e}"))?;
    Ok(out)
}

pub fn encode_jpg(img: &RgbaImage, quality: u8, bg: [u8; 3]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let rgb = flatten(img, bg);
    JpegEncoder::new_with_quality(&mut out, quality.clamp(1, 100))
        .write_image(&rgb, img.width(), img.height(), ExtendedColorType::Rgb8)
        .map_err(|e| format!("JPG: {e}"))?;
    Ok(out)
}

pub fn encode_webp(img: &RgbaImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut enc = image_webp::WebPEncoder::new(&mut out);
    let mut params = image_webp::EncoderParams::default();
    params.use_lossy = quality < 100;
    params.lossy_quality = quality.clamp(1, 100);
    enc.set_params(params);
    let (data, ct) = if is_opaque(img) { (rgb_bytes(img), image_webp::ColorType::Rgb8) } else { (img.as_raw().clone(), image_webp::ColorType::Rgba8) };
    enc.encode(&data, img.width(), img.height(), ct).map_err(|e| format!("WebP: {e}"))?;
    Ok(out)
}

pub fn encode_avif(img: &RgbaImage, quality: u8, speed: u8) -> Result<Vec<u8>, String> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let enc = ravif::Encoder::new()
        .with_quality(quality.clamp(1, 100) as f32)
        .with_alpha_quality(quality.clamp(1, 100) as f32)
        .with_speed(speed.clamp(1, 10))
        .with_num_threads(None);
    let res = if is_opaque(img) {
        let rgb = rgb_bytes(img);
        enc.encode_rgb(ravif::Img::new(rgb.as_rgb(), w, h))
    } else {
        enc.encode_rgba(ravif::Img::new(img.as_raw().as_rgba(), w, h))
    };
    res.map(|e| e.avif_file).map_err(|e| format!("AVIF: {e}"))
}

/// Encode once at the given quality.
pub fn encode(img: &RgbaImage, format: Format, quality: u8, opts: &ExportOptions) -> Result<Vec<u8>, String> {
    let bg = parse_hex(&opts.background).unwrap_or([255, 255, 255]);
    match format {
        Format::Png => encode_png(img),
        Format::Jpg => encode_jpg(img, quality, bg),
        Format::Webp => encode_webp(img, quality),
        Format::Avif => encode_avif(img, quality, opts.avif_speed),
    }
}

/// Width and height from an AVIF file's 'ispe' box (TekPix writes AVIF but does not read it).
pub fn avif_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 32 || &bytes[4..12] != b"ftypavif" {
        return None;
    }
    let i = bytes.windows(4).position(|w| w == b"ispe")?;
    let rd = |o: usize| bytes.get(o..o + 4).map(|b| u32::from_be_bytes(b.try_into().unwrap()));
    Some((rd(i + 8)?, rd(i + 12)?))
}

pub fn kb(n: usize) -> String {
    if n >= 1024 * 1024 { format!("{:.1} MB", n as f64 / 1048576.0) } else { format!("{} KB", n.div_ceil(1024)) }
}

/// Encode with the options; in Target Size mode, binary-search the quality.
pub fn export(img: &RgbaImage, opts: &ExportOptions) -> Result<Encoded, String> {
    let opts = opts.clone().normalized();
    let f = opts.format;
    let Some(target_kb) = opts.target_kb else {
        let bytes = encode(img, f, opts.quality, &opts)?;
        return Ok(Encoded { size: bytes.len(), bytes, quality: if f.lossy() { opts.quality } else { 100 }, format: f, fits: true, message: String::new() });
    };
    if !f.lossy() {
        return Err("PNG is lossless, so it can't be squeezed to a size. Pick JPG, WebP or AVIF for Target Size, or make the picture smaller with Resize.".into());
    }
    let target = target_kb as usize * 1024;
    // Never search above the chosen quality, and keep WebP lossy (100 = lossless there).
    let (mut lo, mut hi) = (1u8, opts.quality.min(if f == Format::Webp { 99 } else { 100 }));
    let mut best: Option<(u8, Vec<u8>)> = None;
    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        let bytes = encode(img, f, mid, &opts)?;
        if bytes.len() <= target {
            best = Some((mid, bytes));
            lo = mid + 1;
        } else {
            if mid == 1 {
                break;
            }
            hi = mid - 1;
        }
    }
    match best {
        Some((q, bytes)) => Ok(Encoded { size: bytes.len(), message: format!("{} at quality {q} fits under {target_kb} KB.", kb(bytes.len())), bytes, quality: q, format: f, fits: true }),
        None => {
            let bytes = encode(img, f, 1, &opts)?;
            let message = format!(
                "Even the lowest quality makes a {} file, above your {target_kb} KB target. Try a smaller picture (Resize), AVIF, or a larger target.",
                kb(bytes.len())
            );
            Ok(Encoded { size: bytes.len(), bytes, quality: 1, format: f, fits: false, message })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{decode, fixtures, metadata};

    fn opts(format: Format) -> ExportOptions {
        ExportOptions { format, avif_speed: 9, ..Default::default() }
    }

    #[test]
    fn exports_from_a_gps_tagged_photo_carry_zero_metadata() {
        // A JPEG full of EXIF (camera, date, GPS), XMP, IPTC and a comment.
        let tagged = fixtures::tagged_jpeg(&fixtures::gradient(96, 64), 6);
        let before = metadata::scan(&tagged);
        assert!(before.exif && before.gps && before.xmp && before.iptc && before.comment);
        let img = decode::decode(&tagged).unwrap().image;
        for f in Format::ALL {
            let out = export(&img, &opts(f)).unwrap();
            let s = metadata::scan(&out.bytes);
            assert!(s.clean(), "{} export must carry no metadata: {s:?}", f.label());
            for needle in [&b"Exif"[..], b"TekCam", b"Spy 3000", b"xmpmeta", b"Photoshop", b"secret", b"GPS"] {
                assert!(!out.bytes.windows(needle.len()).any(|w| w == needle), "{} export contains {:?}", f.label(), String::from_utf8_lossy(needle));
            }
            if f == Format::Avif {
                assert_eq!(avif_dimensions(&out.bytes), Some((64, 96)), "AVIF is upright");
                continue;
            }
            let back = decode::decode(&out.bytes).unwrap();
            assert_eq!((back.image.width(), back.image.height()), (64, 96), "{} decodes upright", f.label());
            assert_eq!(back.meta, decode::MetaSummary::default());
        }
    }

    #[test]
    fn png_is_lossless_and_keeps_transparency() {
        let mut img = fixtures::gradient(40, 30);
        img.put_pixel(3, 3, image::Rgba([10, 20, 30, 0]));
        img.put_pixel(4, 3, image::Rgba([10, 20, 30, 128]));
        let png = export(&img, &opts(Format::Png)).unwrap();
        assert!(png.bytes.starts_with(b"\x89PNG"));
        let back = decode::decode(&png.bytes).unwrap().image;
        assert_eq!(back.get_pixel(4, 3).0, [10, 20, 30, 128]);
        assert_eq!(back.get_pixel(3, 3)[3], 0);
        for y in 0..30 { for x in 0..40 { if (x, y) != (3, 3) { assert_eq!(back.get_pixel(x, y), img.get_pixel(x, y)); } } }
    }

    #[test]
    fn each_format_has_its_signature_and_quality_matters() {
        let img = fixtures::photo_like(160, 120);
        let sig = |b: &[u8]| -> &'static str {
            if b.starts_with(b"\x89PNG") { "png" } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) { "jpg" } else if b.len() > 12 && &b[8..12] == b"WEBP" { "webp" } else if b.len() > 12 && &b[4..12] == b"ftypavif" { "avif" } else { "?" }
        };
        for f in Format::ALL {
            let out = encode(&img, f, 80, &opts(f)).unwrap();
            assert_eq!(sig(&out), f.ext(), "{f:?}");
        }
        for f in [Format::Jpg, Format::Webp, Format::Avif] {
            let small = encode(&img, f, 20, &opts(f)).unwrap().len();
            let big = encode(&img, f, 95, &opts(f)).unwrap().len();
            assert!(small < big, "{f:?}: q20 {small} < q95 {big}");
        }
        // JPG flattens transparency onto the chosen background.
        let clear = crate::ops::solid(16, 16, [0, 0, 0, 0]);
        let j = encode(&clear, Format::Jpg, 95, &ExportOptions { background: "#ff0000".into(), ..opts(Format::Jpg) }).unwrap();
        let p = decode::decode(&j).unwrap().image.get_pixel(8, 8).0;
        assert!(p[0] > 240 && p[1] < 20, "{p:?}");
        // WebP quality 100 is lossless.
        let wl = encode(&img, Format::Webp, 100, &opts(Format::Webp)).unwrap();
        assert_eq!(decode::decode(&wl).unwrap().image, img);
    }

    #[test]
    fn target_size_finds_the_best_quality_that_fits() {
        let img = fixtures::photo_like(320, 240);
        for f in [Format::Jpg, Format::Webp, Format::Avif] {
            let free = export(&img, &ExportOptions { quality: 95, ..opts(f) }).unwrap().size;
            let target_kb = ((free / 1024) / 2).max(2) as u32;
            let o = ExportOptions { quality: 95, target_kb: Some(target_kb), ..opts(f) };
            let r = export(&img, &o).unwrap();
            assert!(r.fits && r.size <= target_kb as usize * 1024, "{f:?}: {} bytes for {target_kb} KB", r.size);
            assert!(r.quality < 95);
            // One step up in quality would not fit (it really is the best).
            if r.quality < 95 {
                let next = encode(&img, f, r.quality + 1, &o).unwrap().len();
                assert!(next > target_kb as usize * 1024, "{f:?}: q{} also fits", r.quality + 1);
            }
            assert!(r.message.contains("fits under"));
        }
        let tiny = export(&img, &ExportOptions { target_kb: Some(1), ..opts(Format::Jpg) }).unwrap();
        assert!(!tiny.fits && tiny.quality == 1 && tiny.message.contains("Even the lowest quality"), "{}", tiny.message);
        assert!(export(&img, &ExportOptions { target_kb: Some(50), ..opts(Format::Png) }).unwrap_err().contains("PNG is lossless"));
    }

    #[test]
    fn options_are_normalised() {
        let o = ExportOptions { quality: 0, avif_speed: 99, background: "red".into(), target_kb: Some(0), ..Default::default() }.normalized();
        assert_eq!((o.quality, o.avif_speed, o.background.as_str(), o.target_kb), (1, 10, "#ffffff", None));
        assert_eq!(Format::parse("JPEG"), Some(Format::Jpg));
        assert_eq!(Format::parse("tiff"), None);
        let j: ExportOptions = serde_json::from_str(r#"{"format":"avif","quality":60,"targetKb":200}"#).unwrap();
        assert_eq!((j.format, j.quality, j.target_kb), (Format::Avif, 60, Some(200)));
        assert_eq!(kb(1), "1 KB");
        assert_eq!(kb(3 * 1024 * 1024), "3.0 MB");
    }
}
