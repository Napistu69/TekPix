//! Test pictures, built in code so the tests and "--diagnose" need no files on disk.
//! The tagged ones carry the kind of hidden data a phone photo or screenshot can leak:
//! camera make and model, the date, GPS coordinates, XMP, IPTC and a comment.
use std::io::Cursor;

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};

/// A smooth colour gradient.
pub fn gradient(w: u32, h: u32) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, y| {
        let fx = x as f32 / (w.max(2) - 1) as f32;
        let fy = y as f32 / (h.max(2) - 1) as f32;
        Rgba([(fx * 255.0) as u8, (fy * 255.0) as u8, ((1.0 - fx) * 200.0 + fy * 55.0) as u8, 255])
    })
}

/// Left half pure red, right half pure blue.
pub fn halves(w: u32, h: u32) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, _| if x < w / 2 { Rgba([255, 0, 0, 255]) } else { Rgba([0, 0, 255, 255]) })
}

/// Something that compresses like a real photo: gradients, waves and a little grain.
pub fn photo_like(w: u32, h: u32) -> RgbaImage {
    let mut seed: u32 = 0x2545_F491;
    RgbaImage::from_fn(w, h, |x, y| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let n = (seed % 23) as f32 - 11.0;
        let (fx, fy) = (x as f32, y as f32);
        let r = 128.0 + 90.0 * (fx / 17.0).sin() + n;
        let g = 110.0 + 80.0 * (fy / 13.0 + fx / 41.0).cos() + n;
        let b = 90.0 + 70.0 * ((fx + fy) / 29.0).sin() + n;
        Rgba([r.clamp(0.0, 255.0) as u8, g.clamp(0.0, 255.0) as u8, b.clamp(0.0, 255.0) as u8, 255])
    })
}

/// A white "screenshot" with rows of dark text-like marks.
pub fn secret_text(w: u32, h: u32) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, y| {
        let ink = (y % 12) < 7 && (x % 9) < 6 && ((x / 9 + y / 12) % 5 != 0);
        if ink { Rgba([20, 20, 30, 255]) } else { Rgba([250, 250, 250, 255]) }
    })
}

pub fn encode_with_image(img: &RgbaImage, f: ImageFormat) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    let d = DynamicImage::ImageRgba8(img.clone());
    let d = if f == ImageFormat::Jpeg || f == ImageFormat::Bmp { DynamicImage::ImageRgb8(d.to_rgb8()) } else { d };
    d.write_to(&mut out, f).expect("encode fixture");
    out.into_inner()
}

// ---- A little TIFF/EXIF writer (little-endian) ----

struct Entry {
    tag: u16,
    kind: u16,
    count: u32,
    data: Vec<u8>,
}

fn ascii(tag: u16, s: &str) -> Entry {
    let mut d = s.as_bytes().to_vec();
    d.push(0);
    Entry { tag, kind: 2, count: d.len() as u32, data: d }
}
fn short(tag: u16, v: u16) -> Entry {
    Entry { tag, kind: 3, count: 1, data: v.to_le_bytes().to_vec() }
}
fn long(tag: u16, v: u32) -> Entry {
    Entry { tag, kind: 4, count: 1, data: v.to_le_bytes().to_vec() }
}
fn rationals(tag: u16, v: &[(u32, u32)]) -> Entry {
    Entry { tag, kind: 5, count: v.len() as u32, data: v.iter().flat_map(|(a, b)| [a.to_le_bytes(), b.to_le_bytes()].concat()).collect() }
}

/// One IFD starting at `start`, with its out-of-line values right after it.
fn ifd(entries: &[Entry], start: u32) -> Vec<u8> {
    let table_len = 2 + 12 * entries.len() as u32 + 4;
    let mut table = (entries.len() as u16).to_le_bytes().to_vec();
    let mut data = Vec::new();
    for e in entries {
        table.extend_from_slice(&e.tag.to_le_bytes());
        table.extend_from_slice(&e.kind.to_le_bytes());
        table.extend_from_slice(&e.count.to_le_bytes());
        if e.data.len() <= 4 {
            let mut v = e.data.clone();
            v.resize(4, 0);
            table.extend_from_slice(&v);
        } else {
            let off = start + table_len + data.len() as u32;
            table.extend_from_slice(&off.to_le_bytes());
            data.extend_from_slice(&e.data);
            if data.len() % 2 == 1 {
                data.push(0);
            }
        }
    }
    table.extend_from_slice(&0u32.to_le_bytes());
    table.extend_from_slice(&data);
    table
}

/// A TIFF block with camera, date, orientation and a GPS position.
pub fn exif_tiff(orientation: u16) -> Vec<u8> {
    let ifd0 = |gps_at: u32| vec![ascii(0x010F, "TekCam"), ascii(0x0110, "TekCam Spy 3000"), short(0x0112, orientation), ascii(0x0132, "2026:12:11 10:00:00"), long(0x8825, gps_at)];
    let size0 = ifd(&ifd0(0), 8).len() as u32;
    let gps_at = 8 + size0;
    let gps = vec![
        Entry { tag: 0x0000, kind: 1, count: 4, data: vec![2, 3, 0, 0] },
        ascii(0x0001, "N"),
        rationals(0x0002, &[(40, 1), (26, 1), (4612, 100)]),
        ascii(0x0003, "W"),
        rationals(0x0004, &[(79, 1), (58, 1), (5600, 100)]),
    ];
    let mut t = b"II*\0".to_vec();
    t.extend_from_slice(&8u32.to_le_bytes());
    t.extend_from_slice(&ifd(&ifd0(gps_at), 8));
    t.extend_from_slice(&ifd(&gps, gps_at));
    t
}

pub const XMP: &str = "<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'><rdf:Description xmlns:dc='http://purl.org/dc/elements/1.1/'><dc:creator>secret creator</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>";

fn segment(marker: u8, payload: &[u8]) -> Vec<u8> {
    let mut s = vec![0xFF, marker];
    s.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
    s.extend_from_slice(payload);
    s
}

/// A JPEG with EXIF (incl. GPS), XMP, IPTC and a comment.
pub fn tagged_jpeg(img: &RgbaImage, orientation: u16) -> Vec<u8> {
    let plain = encode_with_image(img, ImageFormat::Jpeg);
    let mut exif = b"Exif\0\0".to_vec();
    exif.extend_from_slice(&exif_tiff(orientation));
    let mut xmp = b"http://ns.adobe.com/xap/1.0/\0".to_vec();
    xmp.extend_from_slice(XMP.as_bytes());
    let caption = b"secret caption";
    let mut iptc_rec = vec![0x1C, 0x02, 0x78];
    iptc_rec.extend_from_slice(&(caption.len() as u16).to_be_bytes());
    iptc_rec.extend_from_slice(caption);
    let mut ps = b"Photoshop 3.0\0".to_vec();
    ps.extend_from_slice(b"8BIM\x04\x04\0\0");
    ps.extend_from_slice(&(iptc_rec.len() as u32).to_be_bytes());
    ps.extend_from_slice(&iptc_rec);
    if ps.len() % 2 == 1 {
        ps.push(0);
    }
    let mut out = plain[..2].to_vec();
    out.extend(segment(0xE1, &exif));
    out.extend(segment(0xE1, &xmp));
    out.extend(segment(0xED, &ps));
    out.extend(segment(0xFE, b"secret comment"));
    out.extend_from_slice(&plain[2..]);
    out
}

pub fn crc32(bytes: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in bytes {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut c = (data.len() as u32).to_be_bytes().to_vec();
    let mut body = kind.to_vec();
    body.extend_from_slice(data);
    c.extend_from_slice(&body);
    c.extend_from_slice(&crc32(&body).to_be_bytes());
    c
}

/// A PNG with an eXIf chunk (incl. GPS), XMP in iTXt and a tEXt comment.
pub fn tagged_png(img: &RgbaImage, orientation: u16) -> Vec<u8> {
    let plain = encode_with_image(img, ImageFormat::Png);
    let mut xmp = b"XML:com.adobe.xmp\0\0\0\0\0".to_vec();
    xmp.extend_from_slice(XMP.as_bytes());
    let mut out = plain[..33].to_vec(); // signature + IHDR
    out.extend(png_chunk(b"eXIf", &exif_tiff(orientation)));
    out.extend(png_chunk(b"iTXt", &xmp));
    out.extend(png_chunk(b"tEXt", b"Comment\0secret comment"));
    out.extend_from_slice(&plain[33..]);
    out
}

/// A lossless WebP with EXIF (incl. GPS) and XMP chunks.
pub fn tagged_webp(img: &RgbaImage, orientation: u16) -> Vec<u8> {
    let mut out = Vec::new();
    let mut enc = image_webp::WebPEncoder::new(&mut out);
    enc.set_exif_metadata(exif_tiff(orientation));
    enc.set_xmp_metadata(XMP.as_bytes().to_vec());
    enc.encode(img.as_raw(), img.width(), img.height(), image_webp::ColorType::Rgba8).expect("webp fixture");
    out
}

/// An AVIF that declares an EXIF item (to prove the scanner can see one).
pub fn avif_with_exif_item() -> Vec<u8> {
    let img = gradient(16, 16);
    let mut exif = vec![0, 0, 0, 6];
    exif.extend_from_slice(b"Exif\0\0");
    exif.extend_from_slice(&exif_tiff(1));
    let rgb: Vec<rgb::RGB8> = img.pixels().map(|p| rgb::RGB8::new(p[0], p[1], p[2])).collect();
    ravif::Encoder::new().with_speed(10).with_quality(50.0).with_exif(exif).encode_rgb(ravif::Img::new(&rgb[..], 16, 16)).expect("avif fixture").avif_file
}
