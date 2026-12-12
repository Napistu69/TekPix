//! Proof that an exported file carries no hidden data. scan() looks inside a PNG, JPEG,
//! WebP or AVIF file for EXIF (including GPS), XMP, IPTC and text comments, both by walking
//! the file's own structure and by an independent EXIF reader.
use std::io::Cursor;

use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaScan {
    pub exif: bool,
    pub gps: bool,
    pub xmp: bool,
    pub iptc: bool,
    pub comment: bool,
    pub found: Vec<String>,
}

impl MetaScan {
    pub fn clean(&self) -> bool {
        !(self.exif || self.gps || self.xmp || self.iptc || self.comment)
    }
    fn hit(&mut self, what: &str) {
        if !self.found.iter().any(|f| f == what) {
            self.found.push(what.to_string());
        }
    }
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && hay.windows(needle.len()).any(|w| w == needle)
}

pub fn scan(bytes: &[u8]) -> MetaScan {
    let mut s = MetaScan::default();
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        scan_png(bytes, &mut s);
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        scan_jpeg(bytes, &mut s);
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        scan_webp(bytes, &mut s);
    } else if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        scan_isobmff(bytes, &mut s);
    }
    // Independent check: can a real EXIF reader find anything at all?
    if let Ok(ex) = exif::Reader::new().read_from_container(&mut Cursor::new(bytes)) {
        if ex.fields().next().is_some() {
            s.exif = true;
            s.hit("EXIF (reader)");
        }
        if ex.fields().any(|f| f.tag.context() == exif::Context::Gps) {
            s.gps = true;
            s.hit("GPS");
        }
    }
    // Belt and braces: well-known signatures anywhere in the file.
    for (sig, what) in [(&b"Exif\0\0"[..], "EXIF"), (b"http://ns.adobe.com/xap/1.0/", "XMP"), (b"<x:xmpmeta", "XMP"), (b"Photoshop 3.0\0", "IPTC"), (b"8BIM\x04\x04", "IPTC")] {
        if contains(bytes, sig) {
            match what {
                "EXIF" => s.exif = true,
                "XMP" => s.xmp = true,
                _ => s.iptc = true,
            }
            s.hit(what);
        }
    }
    s
}

fn exif_block(data: &[u8], s: &mut MetaScan) {
    s.exif = true;
    s.hit("EXIF");
    // A GPS IFD pointer (tag 0x8825) in either byte order.
    if contains(data, &[0x25, 0x88]) || contains(data, &[0x88, 0x25]) {
        s.gps = true;
        s.hit("GPS");
    }
}

fn scan_png(b: &[u8], s: &mut MetaScan) {
    let mut i = 8;
    while i + 8 <= b.len() {
        let len = u32::from_be_bytes(b[i..i + 4].try_into().unwrap()) as usize;
        let kind = &b[i + 4..i + 8];
        let data = b.get(i + 8..(i + 8 + len).min(b.len())).unwrap_or(&[]);
        match kind {
            b"eXIf" => exif_block(data, s),
            b"iTXt" if data.starts_with(b"XML:com.adobe.xmp") => { s.xmp = true; s.hit("XMP"); }
            b"tEXt" | b"zTXt" | b"iTXt" => {
                if contains(data, b"Raw profile type exif") || contains(data, b"Raw profile type APP1") { s.exif = true; s.hit("EXIF"); }
                if contains(data, b"Raw profile type iptc") { s.iptc = true; s.hit("IPTC"); }
                s.comment = true;
                s.hit("text chunk");
            }
            b"IEND" => break,
            _ => {}
        }
        i += 12 + len;
    }
}

fn scan_jpeg(b: &[u8], s: &mut MetaScan) {
    let mut i = 2;
    while i + 4 <= b.len() {
        if b[i] != 0xFF {
            break;
        }
        let m = b[i + 1];
        if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) {
            i += 2;
            continue;
        }
        if m == 0xDA || m == 0xD9 {
            break; // image data starts; metadata segments all come before it
        }
        let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        let data = b.get(i + 4..(i + 2 + len).min(b.len())).unwrap_or(&[]);
        match m {
            0xE1 if data.starts_with(b"Exif\0") => exif_block(data, s),
            0xE1 if data.starts_with(b"http://ns.adobe.com/xap") || data.starts_with(b"http://ns.adobe.com/xmp") => { s.xmp = true; s.hit("XMP"); }
            0xED => { s.iptc = true; s.hit("IPTC"); }
            0xFE => { s.comment = true; s.hit("comment"); }
            _ => {}
        }
        i += 2 + len;
    }
}

fn scan_webp(b: &[u8], s: &mut MetaScan) {
    let mut i = 12;
    while i + 8 <= b.len() {
        let kind = &b[i..i + 4];
        let len = u32::from_le_bytes(b[i + 4..i + 8].try_into().unwrap()) as usize;
        let data = b.get(i + 8..(i + 8 + len).min(b.len())).unwrap_or(&[]);
        match kind {
            b"EXIF" => exif_block(data, s),
            b"XMP " => { s.xmp = true; s.hit("XMP"); }
            _ => {}
        }
        i += 8 + len + (len & 1);
    }
}

/// AVIF/HEIF: metadata lives as items declared inside the top-level 'meta' box.
fn scan_isobmff(b: &[u8], s: &mut MetaScan) {
    let mut i = 0;
    while i + 8 <= b.len() {
        let mut size = u32::from_be_bytes(b[i..i + 4].try_into().unwrap()) as usize;
        let kind = &b[i + 4..i + 8];
        if size == 1 && i + 16 <= b.len() {
            size = u64::from_be_bytes(b[i + 8..i + 16].try_into().unwrap()) as usize;
        } else if size == 0 {
            size = b.len() - i;
        }
        if size < 8 {
            break;
        }
        if kind == b"meta" {
            let meta = &b[i..(i + size).min(b.len())];
            if contains(meta, b"Exif") { s.exif = true; s.hit("EXIF item"); }
            if contains(meta, b"application/rdf+xml") { s.xmp = true; s.hit("XMP item"); }
        }
        i += size;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    #[test]
    fn finds_everything_in_tagged_inputs() {
        let img = fixtures::gradient(16, 16);
        let j = scan(&fixtures::tagged_jpeg(&img, 1));
        assert!(j.exif && j.gps && j.xmp && j.iptc && j.comment, "{j:?}");
        let p = scan(&fixtures::tagged_png(&img, 1));
        assert!(p.exif && p.gps && p.xmp && p.comment, "{p:?}");
        let w = scan(&fixtures::tagged_webp(&img, 1));
        assert!(w.exif && w.gps && w.xmp, "{w:?}");
        let a = scan(&fixtures::avif_with_exif_item());
        assert!(a.exif, "{a:?}");
        assert!(!j.clean() && !p.clean() && !w.clean() && !a.clean());
    }

    #[test]
    fn plain_files_scan_clean() {
        let img = fixtures::gradient(16, 16);
        for f in [image::ImageFormat::Png, image::ImageFormat::Jpeg, image::ImageFormat::WebP] {
            assert!(scan(&fixtures::encode_with_image(&img, f)).clean(), "{f:?}");
        }
    }
}
