# Changelog

TekPix uses semantic versions (major.minor.patch).

## Unreleased (proposed 0.1.1)

- README shows a real screenshot of the app (Ember theme).
- No MPL-2.0 code ships: option-ext is replaced by an MIT version in patches/option-ext (as in TekWave 0.2); the licence audit now counts only what is compiled into the app. The release step skips quietly when the release already exists.
- Jungle theme accent changed to #55FF00 (was #005500); other Jungle colours unchanged.

## 0.1.0 (2026-12-12)

First release.

- Welcome screen with YouTube, X, Instagram Square, Instagram Portrait and Story / Reel sizes, plus custom sizes. Open, paste or drop PNG, JPG, WebP, BMP and GIF pictures; photos are turned upright from their camera tag.
- Tools: Select, Crop (free, 16:9, 1:1, 4:5, 9:16), Rotate / Flip / Straighten, Resize canvas, Text, Rectangle, Ellipse, Line, Arrow, Numbered step, Soft blur, Pixelate and Redact.
- Adjust panel (brightness, contrast, saturation, warmth, sharpen, vignette) and 10 looks with live previews and a strength slider. Photo edits are done in Rust from the original pixels, with high-quality (Lanczos3) resizing.
- Redact, blur and pixelate are burned into the exported pixels.
- Export to PNG, JPG, WebP or AVIF with quality, a live size estimate and Target size mode; or copy to the clipboard. Exports never carry EXIF, GPS, XMP, IPTC or comments.
- `.tekpix` projects (safe save: written to a temporary file first, then swapped in), undo/redo with a History list, Layers panel, Ctrl+K command palette and keyboard shortcuts.
- Frameless glass window with Ember (default) and Jungle themes and custom colours, app font and text-size settings, sharp at 4K / 150% scaling.
- Settings and About screens, with GitHub and overseer.ae links that open only after a confirm. Update reminder off by default.
- Fully offline: no network permission, a strict content security policy, no telemetry.
- `TekPix --diagnose` self-check (9 checks).
- Known limits: fonts come from the computer (none bundled yet); the "Strip EXIF & GPS metadata" box is always on and cannot be turned off; TekPix opens `.tekpix` files by double-click but does not take over other picture types.
