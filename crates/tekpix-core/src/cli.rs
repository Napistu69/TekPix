//! Files passed on the command line: "TekPix.exe photo.jpg", a double-click in Explorer, or
//! a second launch while TekPix is already open.
use std::path::{Path, PathBuf};

use crate::files::ext;

pub const IMAGE_EXTS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

pub fn is_openable(p: &Path) -> bool {
    let e = ext(p);
    !p.is_dir() && (IMAGE_EXTS.contains(&e.as_str()) || e == "tekpix")
}

fn clean(arg: &str) -> Option<String> {
    let a = arg.trim().trim_matches('"');
    let a = a.strip_prefix("file:///").map(|r| if cfg!(windows) { r.to_string() } else { format!("/{r}") }).unwrap_or_else(|| a.to_string());
    (!a.is_empty()).then_some(a)
}

/// Every picture or project named in `args` (args[0] is the program; flags are ignored).
pub fn parse_open_args(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter().skip(1).filter(|a| !a.starts_with('-')).filter_map(|a| clean(a)).map(|a| {
        let p = PathBuf::from(&a);
        if p.is_absolute() { p } else { cwd.join(p) }
    }).filter(|p| is_openable(p)).take(16).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn picks_pictures_and_projects_and_skips_flags() {
        let cwd = Path::new("/home/w");
        assert_eq!(parse_open_args(&s(&["tekpix", "--diagnose", "notes.txt", "Shot.PNG", "\"b.tekpix\"", "c.jpeg"]), cwd), vec![cwd.join("Shot.PNG"), cwd.join("b.tekpix"), cwd.join("c.jpeg")]);
        assert!(parse_open_args(&s(&["tekpix", "evil.exe", "a.png.exe"]), cwd).is_empty());
    }
}
