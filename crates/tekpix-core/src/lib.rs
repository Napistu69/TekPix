//! TekPix engine. Everything that touches pixels or files lives here, so the desktop shell,
//! the tests and "tekpix --diagnose" all exercise the same code.
pub mod adjust;
pub mod cli;
pub mod decode;
pub mod diagnose;
pub mod export;
pub mod files;
pub mod fixtures;
pub mod looks;
pub mod metadata;
pub mod ops;
pub mod project;
pub mod redact;
pub mod settings;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Raw pixels travel between the window and Rust as an 8-byte header (width, height as
/// little-endian u32) followed by width * height * 4 RGBA bytes.
pub fn pack_rgba(img: &image::RgbaImage) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + img.as_raw().len());
    out.extend_from_slice(&img.width().to_le_bytes());
    out.extend_from_slice(&img.height().to_le_bytes());
    out.extend_from_slice(img.as_raw());
    out
}

/// The reverse of pack_rgba, with every size checked.
pub fn unpack_rgba(bytes: &[u8]) -> Result<image::RgbaImage, String> {
    if bytes.len() < 8 {
        return Err("The picture data is empty.".into());
    }
    let w = u32::from_le_bytes(bytes[0..4].try_into().unwrap());
    let h = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
    if w == 0 || h == 0 || w > decode::MAX_SIDE || h > decode::MAX_SIDE {
        return Err(format!("A {w} x {h} picture is outside what TekPix can handle (1 to {} pixels a side).", decode::MAX_SIDE));
    }
    let need = w as usize * h as usize * 4;
    if bytes.len() - 8 != need {
        return Err(format!("The picture data is the wrong size ({} bytes for {w} x {h}).", bytes.len() - 8));
    }
    image::RgbaImage::from_raw(w, h, bytes[8..].to_vec()).ok_or_else(|| "Bad picture data.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgba_packing_round_trips_and_rejects_bad_sizes() {
        let img = fixtures::gradient(5, 3);
        let p = pack_rgba(&img);
        assert_eq!(p.len(), 8 + 5 * 3 * 4);
        assert_eq!(unpack_rgba(&p).unwrap(), img);
        assert!(unpack_rgba(&p[..p.len() - 1]).is_err());
        assert!(unpack_rgba(&[0, 0, 0, 0, 1, 0, 0, 0]).is_err());
        assert!(unpack_rgba(&[1, 2]).is_err());
    }
}
