//! Opening pictures: PNG, JPEG, WebP, BMP and GIF (first frame). The EXIF orientation is
//! applied on the way in, so the pixels are upright before any metadata is dropped.
use std::io::Cursor;

use image::metadata::Orientation;
use image::{ImageFormat, ImageReader, Limits, RgbaImage};
use serde::Serialize;

pub const MAX_SIDE: u32 = 16384;
pub const MAX_PIXELS: u64 = 100_000_000;
pub const MAX_FILE: u64 = 256 * 1024 * 1024;

/// What the original file carried, so the export can say what it left behind.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaSummary {
    pub exif_fields: usize,
    pub gps: bool,
    pub camera: Option<String>,
    pub taken: Option<String>,
    pub orientation: u16,
}

impl MetaSummary {
    /// "GPS location, camera (Canon EOS R6), date taken and 14 other fields", or "" when clean.
    pub fn describe(&self) -> String {
        if self.exif_fields == 0 {
            return String::new();
        }
        let mut parts = vec![];
        let mut named = 0;
        if self.gps {
            parts.push("GPS location".to_string());
        }
        if let Some(c) = &self.camera {
            parts.push(format!("camera ({c})"));
            named += 1;
        }
        if self.taken.is_some() {
            parts.push("date taken".to_string());
            named += 1;
        }
        let rest = self.exif_fields.saturating_sub(named);
        if rest > 0 {
            parts.push(format!("{rest} other field{}", if rest == 1 { "" } else { "s" }));
        }
        parts.join(", ")
    }
}

pub struct Decoded {
    pub image: RgbaImage,
    pub format: &'static str,
    pub meta: MetaSummary,
}

pub fn sniff(bytes: &[u8]) -> Result<(ImageFormat, &'static str), String> {
    let f = image::guess_format(bytes).map_err(|_| "This file is not a picture TekPix can open. It opens PNG, JPG, WebP, BMP and GIF.".to_string())?;
    let name = match f {
        ImageFormat::Png => "PNG",
        ImageFormat::Jpeg => "JPG",
        ImageFormat::WebP => "WebP",
        ImageFormat::Bmp => "BMP",
        ImageFormat::Gif => "GIF",
        other => return Err(format!("{other:?} pictures are not supported yet. TekPix opens PNG, JPG, WebP, BMP and GIF.")),
    };
    Ok((f, name))
}

/// Read EXIF (from JPEG, PNG or WebP) without trusting it: any error just means "no metadata".
pub fn read_meta(bytes: &[u8]) -> MetaSummary {
    let Ok(ex) = exif::Reader::new().read_from_container(&mut Cursor::new(bytes)) else {
        return MetaSummary::default();
    };
    let text = |tag: exif::Tag| ex.get_field(tag, exif::In::PRIMARY).map(|f| f.display_value().to_string().trim_matches('"').trim().to_string()).filter(|s| !s.is_empty());
    let camera = match (text(exif::Tag::Make), text(exif::Tag::Model)) {
        (Some(a), Some(b)) if b.starts_with(&a) => Some(b),
        (Some(a), Some(b)) => Some(format!("{a} {b}")),
        (a, b) => a.or(b),
    };
    let orientation = ex.get_field(exif::Tag::Orientation, exif::In::PRIMARY).and_then(|f| f.value.get_uint(0)).unwrap_or(1) as u16;
    let exif_fields = ex.fields().count();
    let gps = ex.fields().any(|f| f.tag.context() == exif::Context::Gps);
    let taken = text(exif::Tag::DateTimeOriginal).or_else(|| text(exif::Tag::DateTime));
    MetaSummary {
        exif_fields,
        gps,
        camera: camera.map(|c| c.chars().take(60).collect()),
        taken,
        orientation,
    }
}

pub fn decode(bytes: &[u8]) -> Result<Decoded, String> {
    if bytes.len() as u64 > MAX_FILE {
        return Err("This picture file is larger than 256 MB, which TekPix does not open.".into());
    }
    let (fmt, name) = sniff(bytes)?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), fmt);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_PIXELS * 4 + 64 * 1024 * 1024);
    reader.limits(limits);
    let mut img = reader.decode().map_err(|e| format!("Could not read this {name} picture: {e}"))?;
    if img.width() as u64 * img.height() as u64 > MAX_PIXELS {
        return Err("This picture has more than 100 megapixels, which TekPix does not open.".into());
    }
    let meta = read_meta(bytes);
    if let Some(o) = Orientation::from_exif(meta.orientation.min(255) as u8) {
        img.apply_orientation(o);
    }
    Ok(Decoded { image: img.to_rgba8(), format: name, meta })
}

pub fn decode_path(p: &std::path::Path) -> Result<Decoded, String> {
    let len = std::fs::metadata(p).map_err(|e| format!("Could not open {}: {e}", p.display()))?.len();
    if len > MAX_FILE {
        return Err("This picture file is larger than 256 MB, which TekPix does not open.".into());
    }
    decode(&std::fs::read(p).map_err(|e| format!("Could not open {}: {e}", p.display()))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    #[test]
    fn opens_every_supported_format() {
        let img = fixtures::gradient(24, 16);
        for (fmt, name) in [(ImageFormat::Png, "PNG"), (ImageFormat::Jpeg, "JPG"), (ImageFormat::WebP, "WebP"), (ImageFormat::Bmp, "BMP"), (ImageFormat::Gif, "GIF")] {
            let bytes = fixtures::encode_with_image(&img, fmt);
            let d = decode(&bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!((d.image.width(), d.image.height(), d.format), (24, 16, name));
        }
    }

    #[test]
    fn exif_orientation_is_applied_on_import() {
        // Stored landscape, left half red, right half blue; orientation 6 means "turn 90 clockwise".
        let src = fixtures::halves(32, 16);
        for bytes in [fixtures::tagged_jpeg(&src, 6), fixtures::tagged_png(&src, 6), fixtures::tagged_webp(&src, 6)] {
            let d = decode(&bytes).unwrap();
            assert_eq!(d.meta.orientation, 6);
            assert_eq!((d.image.width(), d.image.height()), (16, 32), "upright after import");
            let top = d.image.get_pixel(8, 4).0;
            let bottom = d.image.get_pixel(8, 28).0;
            assert!(top[0] > 180 && top[2] < 90, "top is red: {top:?}");
            assert!(bottom[2] > 180 && bottom[0] < 90, "bottom is blue: {bottom:?}");
        }
        let plain = decode(&fixtures::encode_with_image(&src, ImageFormat::Png)).unwrap();
        assert_eq!((plain.image.width(), plain.meta.orientation), (32, 0), "0 = no orientation tag");
    }

    #[test]
    fn metadata_is_summarised_for_the_export_report() {
        let d = decode(&fixtures::tagged_jpeg(&fixtures::gradient(16, 16), 1)).unwrap();
        assert!(d.meta.gps);
        assert_eq!(d.meta.camera.as_deref(), Some("TekCam Spy 3000"));
        let s = d.meta.describe();
        assert!(s.starts_with("GPS location, camera (TekCam Spy 3000), date taken"), "{s}");
        assert_eq!(MetaSummary::default().describe(), "");
    }

    #[test]
    fn rejects_non_pictures_and_unsupported_formats() {
        assert!(decode(b"hello world, not a picture").is_err());
        assert!(decode(b"%PDF-1.7\n").is_err());
        let e = decode(b"II*\0\x08\0\0\0\0\0\0\0").err().unwrap();
        assert!(e.contains("not supported") || e.contains("not a picture"), "{e}");
    }
}
