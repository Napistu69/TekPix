//! .tekpix project files: plain, readable JSON. They hold the canvas, the size preset, every
//! layer (Fabric.js JSON), each photo's edit pipeline (adjustments and look), and the photos
//! themselves as metadata-free PNG (base64). Saved with temp file + rename, so a crash never
//! leaves half a project.
//!
//! Note: redaction boxes are burned in only when you export. A project still holds the
//! original photos underneath, so share exports, not project files.
use std::path::Path;

use base64::Engine;
use image::RgbaImage;
use serde::{Deserialize, Serialize};

use crate::files::atomic_write;
use crate::ops::Pipeline;

pub const FORMAT: &str = "tekpix";
pub const FORMAT_VERSION: u32 = 1;
pub const MAX_PROJECT_BYTES: u64 = 768 * 1024 * 1024;
pub const MAX_SOURCES: usize = 64;
pub const NOTE: &str = "TekPix project. Redaction boxes are burned in only when you export; this file still holds the original pictures. Share exports, not project files.";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Canvas {
    pub width: u32,
    pub height: u32,
    /// "#rrggbb" or "transparent".
    pub background: String,
}

/// A photo layer: which source picture it shows and what is done to it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageLayer {
    pub id: String,
    pub source: String,
    #[serde(default)]
    pub pipeline: Pipeline,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceImage {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// The upright picture as PNG, base64. No EXIF or other metadata.
    pub png: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub format: String,
    pub version: u32,
    #[serde(default)]
    pub app_version: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub preset: String,
    pub canvas: Canvas,
    #[serde(default)]
    pub images: Vec<ImageLayer>,
    /// The Fabric.js scene (objects, order, text, shapes, redaction boxes).
    #[serde(default)]
    pub layers: serde_json::Value,
    #[serde(default)]
    pub sources: Vec<SourceImage>,
}

impl Project {
    pub fn new(title: &str, preset: &str, canvas: Canvas) -> Project {
        Project {
            format: FORMAT.into(),
            version: FORMAT_VERSION,
            app_version: crate::VERSION.into(),
            note: NOTE.into(),
            title: title.into(),
            preset: preset.into(),
            canvas,
            images: vec![],
            layers: serde_json::json!({ "objects": [] }),
            sources: vec![],
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT {
            return Err("This is not a TekPix project file.".into());
        }
        if self.version == 0 || self.version > FORMAT_VERSION {
            return Err(format!("This project was made by a newer TekPix (format {}). Please update TekPix to open it.", self.version));
        }
        let m = crate::decode::MAX_SIDE;
        if self.canvas.width == 0 || self.canvas.height == 0 || self.canvas.width > m || self.canvas.height > m {
            return Err("The project's canvas size is not valid.".into());
        }
        if self.sources.len() > MAX_SOURCES {
            return Err(format!("A project can hold at most {MAX_SOURCES} pictures."));
        }
        for i in &self.images {
            if !self.sources.iter().any(|s| s.id == i.source) {
                return Err(format!("The project is missing the picture for layer {}.", i.id));
            }
        }
        if !(self.layers.is_object() || self.layers.is_array() || self.layers.is_null()) {
            return Err("The project's layers are not readable.".into());
        }
        Ok(())
    }

    pub fn to_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self).map_err(|e| e.to_string())
    }

    pub fn from_json(s: &str) -> Result<Project, String> {
        let mut p: Project = serde_json::from_str(s).map_err(|e| format!("This project file is damaged or not a TekPix project ({e})."))?;
        p.validate()?;
        for i in &mut p.images {
            i.pipeline = i.pipeline.clone().normalized();
        }
        Ok(p)
    }
}

pub fn encode_source(id: &str, name: &str, img: &RgbaImage) -> Result<SourceImage, String> {
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new_with_quality(&mut png, image::codecs::png::CompressionType::Fast, image::codecs::png::FilterType::Adaptive)
        .write_image(img.as_raw(), img.width(), img.height(), image::ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    Ok(SourceImage { id: id.into(), name: name.into(), width: img.width(), height: img.height(), png: base64::engine::general_purpose::STANDARD.encode(png) })
}

use image::ImageEncoder;

pub fn decode_source(s: &SourceImage) -> Result<RgbaImage, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(s.png.as_bytes()).map_err(|_| format!("The picture \"{}\" in this project is damaged.", s.name))?;
    let img = crate::decode::decode(&bytes)?.image;
    if img.dimensions() != (s.width, s.height) {
        return Err(format!("The picture \"{}\" in this project is damaged (wrong size).", s.name));
    }
    Ok(img)
}

pub fn save(path: &Path, p: &Project) -> Result<(), String> {
    p.validate()?;
    atomic_write(path, p.to_json()?.as_bytes())
}

pub fn load(path: &Path) -> Result<Project, String> {
    let len = std::fs::metadata(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?.len();
    if len > MAX_PROJECT_BYTES {
        return Err("This project file is too large to open.".into());
    }
    Project::from_json(&std::fs::read_to_string(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fixtures;

    pub fn sample() -> Project {
        let mut p = Project::new("Thumb", "youtube", Canvas { width: 1280, height: 720, background: "#101010".into() });
        let img = fixtures::gradient(40, 20);
        p.sources.push(encode_source("s1", "photo.jpg", &img).unwrap());
        let mut pl = Pipeline::default();
        pl.adjust.brightness = 12.0;
        pl.look = Some("ember-glow".into());
        pl.look_strength = 70.0;
        p.images.push(ImageLayer { id: "L1".into(), source: "s1".into(), pipeline: pl });
        p.layers = serde_json::json!({ "objects": [{ "type": "IText", "text": "Hello", "tpId": "T1" }, { "type": "Rect", "tpKind": "redact", "tpId": "R1" }] });
        p
    }

    #[test]
    fn round_trips_exactly_and_leaves_no_temp_files() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("thumb.tekpix");
        let p = sample();
        save(&path, &p).unwrap();
        let back = load(&path).unwrap();
        assert_eq!(back, p);
        assert_eq!(decode_source(&back.sources[0]).unwrap(), fixtures::gradient(40, 20));
        let text = std::fs::read_to_string(&path).unwrap();
        for k in ["\"format\": \"tekpix\"", "\"canvas\"", "\"preset\": \"youtube\"", "\"lookStrength\"", "\"brightness\"", "\"layers\"", "\"sources\""] {
            assert!(text.contains(k), "readable JSON has {k}");
        }
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn refuses_damaged_or_foreign_files() {
        assert!(Project::from_json("{nope").is_err());
        assert!(Project::from_json(r##"{"format":"psd","version":1,"canvas":{"width":1,"height":1,"background":"#000000"}}"##).unwrap_err().contains("not a TekPix"));
        assert!(Project::from_json(r##"{"format":"tekpix","version":9,"canvas":{"width":1,"height":1,"background":"#000000"}}"##).unwrap_err().contains("newer TekPix"));
        assert!(Project::from_json(r##"{"format":"tekpix","version":1,"canvas":{"width":0,"height":1,"background":"#000000"}}"##).is_err());
        let mut p = sample();
        p.sources.clear();
        assert!(p.validate().unwrap_err().contains("missing the picture"));
        let mut bad = sample();
        bad.sources[0].png = "!!!".into();
        assert!(decode_source(&bad.sources[0]).is_err());
        let minimal = Project::from_json(r##"{"format":"tekpix","version":1,"canvas":{"width":10,"height":10,"background":"transparent"}}"##).unwrap();
        assert!(minimal.images.is_empty());
    }

    #[test]
    fn saved_sources_carry_no_metadata() {
        let tagged = fixtures::tagged_jpeg(&fixtures::gradient(24, 24), 1);
        let img = crate::decode::decode(&tagged).unwrap().image;
        let s = encode_source("s", "x.jpg", &img).unwrap();
        let png = base64::engine::general_purpose::STANDARD.decode(s.png).unwrap();
        assert!(crate::metadata::scan(&png).clean());
    }
}
