import { describe, expect, it } from "vitest";
import looksRs from "../../crates/tekpix-core/src/looks.rs?raw";
import settingsRs from "../../crates/tekpix-core/src/settings.rs?raw";
import { pixelateData } from "./effects";
import { FORMATS, fileNameFor, formatBytes, jsonHeader, packBitmap, removedReport, unpackBitmap, withExtension } from "./format";
import { arrowPolygon, centredBox, clipBox, dragBox, fitScale, nextStep, nextZoom } from "./geometry";
import { History } from "./history";
import { LOOKS, SLIDERS, defaultPipeline, isDefaultPipeline, normalizePipeline, outputSize } from "./pipeline";
import { CROP_RATIOS, PRESETS, clampSize, presetLabel } from "./presets";
import { SHORTCUTS, TOOLS, isTypingTarget, toolForKey } from "./shortcuts";
import { DEFAULT_SETTINGS, FONT_FAMILIES, THEMES, applyTheme, contrastRatio, normalizeSettings, readableAccent, resolveTheme, themeKey } from "./theme";

describe("themes", () => {
  it("starts on Ember, with the update reminder off", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("ember");
    expect(DEFAULT_SETTINGS.updateCheck).toBe(false);
    expect(normalizeSettings({}).updateCheck).toBe(false);
    expect(normalizeSettings({ updateCheck: "yes" as unknown as boolean }).updateCheck).toBe(false);
    expect(THEMES.ember.label).toBe("Ember");
  });
  it("has Jungle with the exact colours Napištu chose", () => {
    const j = THEMES.jungle.vars;
    expect(THEMES.jungle.label).toBe("Jungle");
    expect(j.text.toUpperCase()).toBe("#FFFFFF");
    expect(j.accent.toUpperCase()).toBe("#55FF00");
    expect(j.bg3.toUpperCase()).toBe("#00AA00");
    expect(j.button.toUpperCase()).toBe("#00FF7F");
    expect(contrastRatio(j.button, j.buttonText)).toBeGreaterThan(7);
  });
  it("reads old and odd theme names", () => {
    expect(themeKey("TekTribe Ember")).toBe("ember");
    expect(themeKey("Jungle")).toBe("jungle");
    expect(themeKey(42)).toBe("ember");
  });
  it("layers custom colours on top and keeps text readable", () => {
    const s = normalizeSettings({ theme: "custom", custom: { text: null, accent: "#112233", background: "#FAFAFA", button: "#000000" } });
    const v = resolveTheme(s);
    expect(v.light).toBe(true);
    expect(v.button).toBe("#000000");
    expect(v.buttonText).toBe("#ffffff");
    expect(contrastRatio(v.accentText!, v.bg2)).toBeGreaterThanOrEqual(4.5);
    expect(readableAccent("#ffffff", "#ffffff", "#000000")).not.toBe("#ffffff");
  });
  it("applies colours and the font to the page", () => {
    const el = document.createElement("div");
    applyTheme(normalizeSettings({ theme: "jungle", fontSize: 18 }), el);
    expect(el.style.getPropertyValue("--button")).toBe("#00ff7f");
    expect(el.style.getPropertyValue("--font-size")).toBe("18px");
  });
  it("cleans bad settings the same way Rust does", () => {
    const s = normalizeSettings({ fontSize: 99, exportQuality: 0, exportFormat: "gif" as never, fontFamily: "Comic", custom: { text: "red", accent: null, background: null, button: null } });
    expect(s.fontSize).toBe(24);
    expect(s.exportQuality).toBe(1);
    expect(s.exportFormat).toBe("png");
    expect(s.fontFamily).toBe("Segoe UI");
    expect(s.custom.text).toBeNull();
    expect(normalizeSettings({ rememberRecent: false, recent: ["a"] }).recent).toEqual([]);
  });
  it("offers the same fonts as settings.rs", () => {
    const rs = /FONTS: \[&str; \d+\] = \[([^\]]+)\]/.exec(settingsRs)![1].match(/"([^"]+)"/g)!.map((x) => x.slice(1, -1));
    expect(FONT_FAMILIES).toEqual(rs);
  });
});

describe("photo pipeline", () => {
  it("lists the same ten looks as looks.rs, in order", () => {
    const rs = [...looksRs.matchAll(/Look \{ id: "([^"]+)", name: "([^"]+)"/g)].map((m) => ({ id: m[1], name: m[2] }));
    expect(rs).toHaveLength(10);
    expect(LOOKS).toEqual(rs);
  });
  it("normalizes like the Rust side", () => {
    const p = normalizePipeline({ rotate: 5, straighten: 90, adjust: { brightness: 500, contrast: -500, saturation: 0, temperature: 0, sharpen: -3, vignette: 0 }, look: "nope", lookStrength: 120 });
    expect(p.rotate).toBe(1);
    expect(p.straighten).toBe(45);
    expect(p.adjust.brightness).toBe(100);
    expect(p.adjust.contrast).toBe(-100);
    expect(p.adjust.sharpen).toBe(0);
    expect(p.look).toBeNull();
    expect(p.lookStrength).toBe(100);
    expect(normalizePipeline({ rotate: -1 }).rotate).toBe(3);
    expect(isDefaultPipeline(defaultPipeline())).toBe(true);
    expect(SLIDERS.map((s) => s.key)).toEqual(["brightness", "contrast", "saturation", "temperature", "sharpen", "vignette"]);
  });
  it("works out the size after turns and crops", () => {
    expect(outputSize({ ...defaultPipeline(), rotate: 1 }, 400, 300)).toEqual([300, 400]);
    expect(outputSize({ ...defaultPipeline(), rotate: 2, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }, 400, 300)).toEqual([200, 150]);
  });
});

describe("sizes and presets", () => {
  it("has the five social presets with their exact sizes", () => {
    expect(PRESETS.map((p) => [p.label, p.width, p.height])).toEqual([
      ["YouTube Thumbnail", 1280, 720], ["X Post", 1200, 675], ["Instagram Square", 1080, 1080], ["Instagram Portrait", 1080, 1350], ["Story / Reel", 1080, 1920],
    ]);
    expect(presetLabel("youtube")).toBe("YouTube Thumbnail");
    expect(presetLabel("custom")).toBe("Custom");
    expect(presetLabel("photo")).toBe("Photo");
  });
  it("clamps custom sizes", () => {
    expect(clampSize("5", "99999")).toEqual([16, 8192]);
    expect(clampSize("abc", 640.4)).toEqual([1080, 640]);
    expect(CROP_RATIOS[0].ratio).toBeNull();
  });
});

describe("geometry", () => {
  it("draws arrows from tail to tip", () => {
    const pts = arrowPolygon({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
    expect(pts).toHaveLength(7);
    expect(pts[3]).toEqual({ x: 100, y: 0 });
    expect(arrowPolygon({ x: 1, y: 1 }, { x: 1, y: 1 }, 5)).toEqual([]);
  });
  it("turns drags into boxes in any direction and keeps a shape", () => {
    expect(dragBox({ x: 50, y: 50 }, { x: 10, y: 20 })).toEqual({ left: 10, top: 20, width: 40, height: 30 });
    const sq = dragBox({ x: 0, y: 0 }, { x: 40, y: 10 }, 1);
    expect(sq.width).toBe(sq.height);
  });
  it("fits and fills", () => {
    expect(fitScale(200, 100, 100, 100, "contain")).toBe(0.5);
    expect(fitScale(200, 100, 100, 100, "cover")).toBe(1);
    expect(centredBox(1600, 900, 1)).toEqual({ left: 350, top: 0, width: 900, height: 900 });
    expect(clipBox({ left: -10, top: -10, width: 50, height: 50 }, 30, 30)).toEqual({ left: 0, top: 0, width: 30, height: 30 });
    expect(clipBox({ left: 40, top: 0, width: 5, height: 5 }, 30, 30)).toBeNull();
  });
  it("steps zoom and badge numbers", () => {
    expect(nextZoom(1, 1)).toBe(1.25);
    expect(nextZoom(0.9, -1)).toBe(0.75);
    expect(nextZoom(4, 1)).toBe(4);
    expect(nextStep([])).toBe(1);
    expect(nextStep([1, 4, 2])).toBe(5);
  });
});

describe("undo history", () => {
  it("undoes, redoes, drops the redo branch, amends and jumps", () => {
    const h = new History<number>(3);
    h.reset("start", 0);
    h.push("a", 1); h.push("b", 2);
    expect(h.undo()).toBe(1);
    expect(h.canRedo).toBe(true);
    h.push("c", 3);
    expect(h.canRedo).toBe(false);
    expect(h.labels).toEqual(["start", "a", "c"]);
    h.amend(30);
    expect(h.current).toBe(30);
    h.push("d", 4);
    expect(h.labels).toEqual(["a", "c", "d"]);
    expect(h.jump(0)).toBe(1);
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toBe(30);
  });
});

describe("files and bytes", () => {
  it("names exports safely and fixes extensions", () => {
    expect(fileNameFor('My: "Thumb".tekpix', "jpg")).toBe("My Thumb.jpg");
    expect(fileNameFor("", "avif")).toBe("TekPix.avif");
    expect(withExtension("C:\\x\\a.jpeg", "jpg")).toBe("C:\\x\\a.jpeg");
    expect(withExtension("a", "webp")).toBe("a.webp");
    expect(FORMATS.map((f) => f.id)).toEqual(["png", "jpg", "webp", "avif"]);
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(1500)).toBe("2 KB");
    expect(formatBytes(3 * 1048576)).toBe("3.0 MB");
  });
  it("reports what the export leaves behind", () => {
    expect(removedReport([{ exifFields: 0, gps: false, camera: null, taken: null, orientation: 0 }])).toBe("");
    const r = removedReport([{ exifFields: 12, gps: true, camera: "TekCam", taken: "2026", orientation: 1 }]);
    expect(r).toContain("GPS location");
    expect(r).toContain("TekCam");
    expect(r).toContain("12 EXIF fields");
  });
  it("packs bitmaps the way Rust unpacks them, and headers survive any language", () => {
    const b = { width: 2, height: 1, rgba: new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]) };
    const packed = packBitmap(b);
    expect([...packed.slice(0, 8)]).toEqual([2, 0, 0, 0, 1, 0, 0, 0]);
    expect([...unpackBitmap(packed).rgba]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(() => unpackBitmap(packed.slice(0, 10))).toThrow();
    const h = jsonHeader({ path: "C:\\Bilder\\Napištu ॐ.png" });
    expect(h).toMatch(/^[A-Za-z0-9+/=]+$/);
    const back = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(h), (c) => c.charCodeAt(0))));
    expect(back.path).toBe("C:\\Bilder\\Napištu ॐ.png");
  });
});

describe("pixelate preview", () => {
  it("averages each block like the Rust pixelate", () => {
    const data = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255, 200, 200, 200, 255, 50, 50, 50, 255]);
    const img = { width: 2, height: 2, data, colorSpace: "srgb" } as unknown as ImageData;
    pixelateData(img, 2);
    expect([...data.slice(0, 4)]).toEqual([87, 87, 87, 255]);
    expect([...data.slice(12, 16)]).toEqual([87, 87, 87, 255]);
  });
});

describe("tools and keys", () => {
  it("has all 13 tools in order with unique keys", () => {
    expect(TOOLS.map((t) => t.label)).toEqual(["Select", "Crop", "Rotate / Straighten", "Resize", "Text", "Rectangle", "Ellipse", "Line", "Arrow", "Numbered step", "Soft blur", "Pixelate", "Redact"]);
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(13);
    expect(toolForKey("x")).toBe("redact");
    expect(toolForKey("q")).toBeNull();
    expect(SHORTCUTS.some(([k]) => k === "Ctrl+K")).toBe(true);
  });
  it("ignores shortcuts while typing", () => {
    expect(isTypingTarget(document.createElement("input"))).toBe(true);
    expect(isTypingTarget(document.createElement("div"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
