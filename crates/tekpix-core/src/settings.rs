//! Settings, stored as settings.json in TekPix's own app-data folder. Field names match
//! src/lib/types.ts. Unknown or broken values fall back to the defaults.
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::export::Format;
use crate::files::atomic_write;

pub const THEMES: [&str; 3] = ["ember", "jungle", "custom"];
pub const FONTS: [&str; 6] = ["Segoe UI", "Inter", "Calibri", "Verdana", "Atkinson Hyperlegible", "System"];

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Custom {
    pub text: Option<String>,
    pub accent: Option<String>,
    pub background: Option<String>,
    pub button: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: String,
    pub custom: Custom,
    pub font_family: String,
    pub font_size: u32,
    pub export_format: Format,
    pub export_quality: u8,
    pub avif_speed: u8,
    pub remember_recent: bool,
    /// Off by default. When on, About offers to open the GitHub releases page in your
    /// browser (after you confirm). TekPix itself never connects to the internet.
    pub update_check: bool,
    pub recent: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: "ember".into(),
            custom: Custom::default(),
            font_family: "Segoe UI".into(),
            font_size: 14,
            export_format: Format::Png,
            export_quality: 85,
            avif_speed: 6,
            remember_recent: true,
            update_check: false,
            recent: vec![],
        }
    }
}

fn hex_colour(v: &Option<String>) -> Option<String> {
    v.as_ref().filter(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())).map(|s| s.to_ascii_lowercase())
}

impl Settings {
    /// Same rules as normalizeSettings() in src/lib/theme.ts.
    pub fn normalized(mut self) -> Settings {
        let d = Settings::default();
        let t = self.theme.trim().to_ascii_lowercase();
        self.theme = if t == "tektribe ember" { "ember".into() } else if THEMES.contains(&t.as_str()) { t } else { d.theme.clone() };
        if !FONTS.contains(&self.font_family.as_str()) {
            self.font_family = d.font_family.clone();
        }
        self.font_size = if (11..=24).contains(&self.font_size) { self.font_size } else { d.font_size };
        self.export_quality = self.export_quality.clamp(1, 100);
        self.avif_speed = self.avif_speed.clamp(1, 10);
        self.custom = Custom { text: hex_colour(&self.custom.text), accent: hex_colour(&self.custom.accent), background: hex_colour(&self.custom.background), button: hex_colour(&self.custom.button) };
        if !self.remember_recent {
            self.recent.clear();
        }
        self.recent.retain(|r| !r.is_empty());
        self.recent.truncate(12);
        self
    }

    /// Settings files from any version load; a value that no longer parses falls back.
    pub fn load(p: &Path) -> Settings {
        let Ok(s) = std::fs::read_to_string(p) else { return Settings::default() };
        if let Ok(v) = serde_json::from_str::<Settings>(&s) {
            return v.normalized();
        }
        let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&s) else { return Settings::default() };
        if let Some(o) = v.as_object_mut() {
            if o.get("exportFormat").and_then(|f| f.as_str()).and_then(Format::parse).is_none() {
                o.remove("exportFormat");
            }
        }
        serde_json::from_value::<Settings>(v).unwrap_or_default().normalized()
    }

    pub fn save(&self, p: &Path) -> Result<(), String> {
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        atomic_write(p, serde_json::to_string_pretty(self).map_err(|e| e.to_string())?.as_bytes())
    }
}

/// "Clear all local data": settings and the recent-files list.
pub fn clear_all(data_dir: &Path) -> Result<(), String> {
    let p = data_dir.join("settings.json");
    if p.exists() {
        std::fs::remove_file(&p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_ember_with_update_check_off() {
        let s = Settings::default();
        assert_eq!(s.theme, "ember");
        assert!(!s.update_check);
        let j = serde_json::to_value(&s).unwrap();
        for k in ["theme", "custom", "fontFamily", "fontSize", "exportFormat", "exportQuality", "avifSpeed", "rememberRecent", "updateCheck", "recent"] {
            assert!(j.get(k).is_some(), "missing {k} (must match src/lib/types.ts)");
        }
        assert_eq!(j["exportFormat"], "png");
    }

    #[test]
    fn odd_values_are_normalised() {
        let s: Settings = serde_json::from_str(r##"{"theme":"TekTribe Ember","fontSize":400,"fontFamily":"Comic","exportQuality":0,"avifSpeed":50,"custom":{"text":"#FFFFFF","accent":"green"},"rememberRecent":false,"recent":["a.png"]}"##).unwrap();
        let s = s.normalized();
        assert_eq!((s.theme.as_str(), s.font_size, s.font_family.as_str(), s.export_quality, s.avif_speed), ("ember", 14, "Segoe UI", 1, 10));
        assert_eq!(s.custom.text.as_deref(), Some("#ffffff"));
        assert_eq!(s.custom.accent, None);
        assert!(s.recent.is_empty());
        let j: Settings = serde_json::from_str(r#"{"theme":"Jungle"}"#).unwrap();
        assert_eq!(j.normalized().theme, "jungle");
    }

    #[test]
    fn save_load_and_clear() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("settings.json");
        let mut s = Settings::default();
        s.theme = "jungle".into();
        s.export_format = Format::Avif;
        s.save(&p).unwrap();
        assert_eq!(Settings::load(&p), s);
        std::fs::write(&p, r#"{"theme":"jungle","exportFormat":"tiff"}"#).unwrap();
        let l = Settings::load(&p);
        assert_eq!((l.theme.as_str(), l.export_format), ("jungle", Format::Png), "one bad value does not lose the rest");
        std::fs::write(&p, "{broken").unwrap();
        assert_eq!(Settings::load(&p), Settings::default());
        clear_all(d.path()).unwrap();
        assert!(!p.exists());
    }
}
