#!/usr/bin/env python3
"""Draw assets/icon.png (1024 px) to match assets/icon.svg, using Pillow only.

Then: npx tauri icon assets/icon.png -o src-tauri/icons   (makes the .ico, .icns and PNG sizes)
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
S = 4  # draw at 4x and shrink, for smooth edges
N = 1024 * S


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def main():
    a, b = hexrgb("#2c140e"), hexrgb("#5c2615")
    small = Image.new("RGBA", (256, 256))
    px = small.load()
    for y in range(256):
        for x in range(256):
            t = (x + y) / 510
            px[x, y] = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (255,)
    bg = small.resize((N, N), Image.BILINEAR)
    mask = Image.new("L", (N, N), 0)
    ImageDraw.Draw(mask).rounded_rectangle([32 * S, 32 * S, 992 * S, 992 * S], radius=200 * S, fill=255)
    img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    img.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(img)
    s = lambda pts: [(x * S, y * S) for x, y in pts]
    # The photo: a cream frame with a dark sky inside.
    d.rounded_rectangle([176 * S, 232 * S, 848 * S, 792 * S], radius=64 * S, fill="#f7ebdf")
    d.rounded_rectangle([224 * S, 280 * S, 800 * S, 744 * S], radius=28 * S, fill="#2c140e")
    # Gold sun.
    r = 58 * S
    cx, cy = 650 * S, 392 * S
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill="#d9a441")
    # Ember and gold mountains, clipped to the photo.
    hills = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hills)
    hd.polygon(s([(224, 744), (224, 640), (392, 452), (560, 650), (630, 590), (800, 744)]), fill="#e5573b")
    hd.polygon(s([(470, 744), (630, 560), (800, 700), (800, 744)]), fill="#d9a441")
    clip = Image.new("L", (N, N), 0)
    ImageDraw.Draw(clip).rounded_rectangle([224 * S, 280 * S, 800 * S, 744 * S], radius=28 * S, fill=255)
    img.paste(hills, (0, 0), Image.composite(hills.getchannel("A"), Image.new("L", (N, N), 0), clip))
    # A small spark in the corner: "make it shine".
    sp = s([(816, 168), (838, 226), (896, 248), (838, 270), (816, 328), (794, 270), (736, 248), (794, 226)])
    d.polygon(sp, fill="#d9a441")
    out = img.resize((1024, 1024), Image.LANCZOS)
    (ROOT / "assets").mkdir(exist_ok=True)
    (ROOT / "public").mkdir(exist_ok=True)
    out.save(ROOT / "assets" / "icon.png")
    out.resize((256, 256), Image.LANCZOS).save(ROOT / "public" / "icon.png")
    print("wrote assets/icon.png and public/icon.png")


if __name__ == "__main__":
    main()
