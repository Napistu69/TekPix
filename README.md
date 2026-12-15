# TekPix

**Thumbnail in a minute.** TekPix is a small, private photo and thumbnail editor for Windows (it also runs on macOS and Linux). Pick a size for YouTube, X or Instagram, drop in a picture, add text and arrows, hide anything private, and export a small, clean file.

Everything happens on your computer. TekPix never goes online, has no account and no tracking, and every file it saves is built from pixels only, so **your GPS location, camera and date never leak out with your pictures.**

Free and open source under the MIT License. Part of the TekTribe Ecosystem: [overseer.ae](https://overseer.ae).

![TekPix in the Ember theme: the start screen with thumbnail and post sizes](docs/screenshots/tekpix-ember.png)

## What it does

- **Ready-made sizes:** YouTube Thumbnail 1280×720, X Post 1200×675, Instagram Square 1080×1080, Instagram Portrait 1080×1350, Story / Reel 1080×1920, or any custom size.
- **Bring pictures in** with Open, Paste (Ctrl+V) or drag-and-drop. PNG, JPG, WebP, BMP and GIF. Photos are turned upright automatically.
- **Fix the photo:** crop (free, 16:9, 1:1, 4:5, 9:16), rotate, flip, straighten, resize the canvas.
- **Adjust:** brightness, contrast, saturation, warmth, sharpen and vignette.
- **10 looks:** Ember Glow, Jungle Lush, Crisp Studio, Film Warm, Cool Slate, High Contrast B&W, Vintage Fade, Golden Hour, Cinematic Teal and Soft Matte, each with a strength slider.
- **Draw on it:** text (font, size, weight, outline, shadow), rectangles, ellipses, lines, arrows and numbered step badges.
- **Hide things:** soft blur, pixelate, and **Redact**, which is burned into the exported pixels so what was under it is gone for good.
- **Export** to PNG, JPG, WebP or AVIF with a quality slider, a live size estimate and an optional **target size** (for example "under 500 KB"). Or copy the finished picture straight to the clipboard.
- **Projects:** save your work as a `.tekpix` file and pick up later. Unlimited undo while you work, with a History list.
- **Looks the TekTribe way:** frosted glass, the **Ember** theme by default, **Jungle** green, or your own text, accent, background and button colours. Sharp at any Windows scaling, including 4K at 150%.

## Install (Windows)

Download from the [Releases page](https://github.com/Napistu69/TekPix/releases):

- **TekPix_0.1.0_x64-setup.exe**: the installer. Later versions install over it and keep your shortcuts.
- **TekPix-0.1.0-windows-portable.zip**: no install. Unzip anywhere and run `TekPix.exe`.

To check a download, compare it with `TekPix-0.1.0-SHA256SUMS.txt` (in PowerShell: `Get-FileHash .\TekPix_0.1.0_x64-setup.exe`).

## Use

1. Pick a size on the welcome screen, or open, paste or drop a picture.
2. Pick a tool on the left. The strip above the picture shows that tool's options.
3. Use the panel on the right for Adjust, Filters (looks), Layers and History.
4. Press **Export** (Ctrl+E). Choose the format, quality or target size, then **Export to File** or **Copy to Clipboard**.

| Keys | Does |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New, open, save project |
| Ctrl+V | Paste a picture |
| Ctrl+E / Ctrl+Shift+C | Export / copy picture |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+D, Delete, arrows | Duplicate, delete, nudge (Shift = 10 px) |
| Ctrl+0 / Ctrl+1 / Ctrl + and - | Fit, 100%, zoom |
| Space + drag | Move around the picture |
| Ctrl+K | Quick commands: type a few letters and press Enter |
| V C R S T U O L A N B P X | Select, Crop, Rotate, reSize, Text, Rectangle, Ellipse, Line, Arrow, Numbered step, Blur, Pixelate, Redact |

**Settings** (gear icon): theme and colours, app font and text size, export defaults, a "remember recent files" switch, an update reminder (off by default), and a button to clear everything TekPix saved on this computer.

**About** (i icon): version, and links to this GitHub page and overseer.ae. Links only open after you confirm.

## Privacy, plainly

- No internet use at all. The app has no network permission and its security policy blocks remote addresses.
- No telemetry, no accounts, no update pings. The update reminder is off unless you turn it on, and even then it only offers to open the releases page in your browser.
- Exports and clipboard copies are built from pixels only: no EXIF, GPS, XMP, IPTC, comments or thumbnails. The export window tells you what was left behind.
- Blur and pixelate can sometimes be partly undone by clever software. For passwords, faces and addresses, use **Redact**.

## Self-check

Run `TekPix.exe --diagnose` to have TekPix test itself (decoding, edits, looks, redaction, all four formats, metadata stripping, target size, projects, and the offline lock). It prints PASS lines and saves the report to your temp folder.

## Build it yourself

Needs Node 22, Rust (stable) and Python 3. On Linux, also the WebKitGTK packages Tauri lists.

```
npm ci
npm test
npm run build
cargo test --workspace
npx tauri build --bundles nsis   # Windows installer
python3 scripts/license_audit.py # licence check
```

## Licence

MIT. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
