import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

// jsdom has no real canvas, so the Fabric editor is swapped for a small stand-in with the same surface.
const h = vi.hoisted(() => ({ editors: [] as unknown[] }));
vi.mock("./lib/editor", async () => {
  const { defaultPipeline } = await vi.importActual<typeof import("./lib/pipeline")>("./lib/pipeline");
  const DEFAULT_STYLE = { color: "#E5573B", fill: null, strokeWidth: 8, fontFamily: "Segoe UI", fontSize: 96, fontWeight: 900, outline: "#000000", outlineWidth: 6, shadow: true, redactColor: "#000000", effectStrength: 14 };
  type L = { id: string; kind: string; name: string; visible: boolean; locked: boolean; selected: boolean };
  type Ev = { change(l: string): void; select(): void; view(): void; toolDone(): void; error(m: string): void };
  class Editor {
    doc = { width: 1280, height: 720, background: "#ffffff" };
    tool = "select";
    style = { ...DEFAULT_STYLE };
    photos = new Map<string, { source: string; pipeline: ReturnType<typeof defaultPipeline>; width: number; height: number; name: string }>();
    objs: L[] = [];
    spaceDown = false; autoFit = true; cropping = false; zoom = 0.5; n = 0;
    canvas = { discardActiveObject() {}, requestRenderAll() {} };
    constructor(_el: unknown, _host: unknown, _api: unknown, public ev: Ev) {
      h.editors.push(this);
      // Like the real editor: it fits the view (and may report a selection) while still being built.
      this.ev.view();
      this.ev.select();
    }
    dispose() {}
    fit() { this.zoom = 0.5; this.ev.view(); }
    setZoom(z: number) { this.zoom = z; this.ev.view(); }
    zoomStep(d: number) { this.setZoom(this.zoom * (d > 0 ? 2 : 0.5)); }
    setTool(t: string) { this.tool = t; }
    startCrop() { this.cropping = true; }
    applyCrop() { this.cropping = false; this.doc = { ...this.doc, width: 800 }; this.ev.change("Crop to 800 x 720"); return true; }
    cancelCrop() { this.cropping = false; }
    addPhoto(o: { id: string; name: string; width: number; height: number }) {
      const id = "o" + ++this.n;
      this.photos.set(id, { source: o.id, pipeline: defaultPipeline(), width: o.width, height: o.height, name: o.name });
      this.objs.push({ id, kind: "photo", name: o.name, visible: true, locked: false, selected: false });
      return id;
    }
    addText() { this.objs.push({ id: "o" + ++this.n, kind: "text", name: "Your text", visible: true, locked: false, selected: false }); this.ev.change("Add text"); }
    targetPhoto() { return [...this.photos.keys()][0] ?? null; }
    async setPipeline(id: string, p: ReturnType<typeof defaultPipeline>) { this.photos.get(id)!.pipeline = p; }
    fitDocToPhoto() {}
    setBackground(bg: string) { this.doc = { ...this.doc, background: bg }; }
    placePhoto() { this.ev.change("Fill canvas"); }
    resizeDoc(w: number, hh: number) { this.doc = { ...this.doc, width: w, height: hh }; this.ev.change("Resize to " + w + " x " + hh); }
    applyStyle(p: object) { this.style = { ...this.style, ...p }; return false; }
    layers() { return this.objs.map((o) => ({ ...o })); }
    selectedKinds() { return []; }
    selectLayer() {}
    moveLayer() {}
    toggleVisible(id: string) { const o = this.objs.find((x) => x.id === id)!; o.visible = !o.visible; this.ev.change(o.visible ? "Show layer" : "Hide layer"); }
    toggleLock() {}
    deleteLayer(id: string) { this.objs = this.objs.filter((o) => o.id !== id); this.ev.change("Delete layer"); }
    deleteSelected() { return false; }
    async duplicateSelected() {}
    nudge() { return false; }
    isEditingText() { return false; }
    regions() { return [{ kind: "redact", x: 1, y: 2, w: 3, h: 4, strength: 0, color: "#000000" }]; }
    sources() { return [...this.photos.values()].map((p) => p.source); }
    snapshot() { return structuredClone({ doc: this.doc, objects: this.objs, photos: Object.fromEntries(this.photos) }); }
    async restore(s: { doc: Editor["doc"]; objects: L[]; photos: Record<string, never> }) { this.doc = { ...s.doc }; this.objs = structuredClone(s.objects); this.photos = new Map(Object.entries(structuredClone(s.photos))); }
    async renderFinal() { return { width: this.doc.width, height: this.doc.height, rgba: new Uint8ClampedArray(4) }; }
  }
  return { Editor, DEFAULT_STYLE, PREVIEW_MAX: 2048, TEXT_FONTS: ["Segoe UI", "Impact"], EFFECTS: ["blur", "pixelate", "redact"] };
});

import App from "./App";
import { LINKS, mockApi, type Api } from "./lib/api";

type FakeEditor = { doc: { width: number; height: number }; photos: Map<string, { pipeline: { adjust: { brightness: number } } }>; addText(): void; objs: unknown[] };
const editor = () => h.editors[h.editors.length - 1] as FakeEditor;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; h.editors.length = 0; });

const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function mount(api: Api) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<App api={api} />));
  await settle();
  return host;
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const $$ = (sel: string) => [...document.querySelectorAll(sel)] as HTMLElement[];
const byLabel = (label: string) => $('[aria-label="' + label + '"]');
const byText = (tag: string, text: string | RegExp) => $$(tag).find((e) => (typeof text === "string" ? e.textContent?.trim() === text : text.test(e.textContent ?? ""))) ?? null;
async function click(el: Element | null) { expect(el, "element to click").toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await settle(); }
async function setValue(el: Element | null, value: string) {
  expect(el).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el!.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
}
async function key(k: string, opts: KeyboardEventInit = {}) {
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts })); });
  await settle();
}
async function youtube(api: Api) { await mount(api); await click(byLabel("YouTube Thumbnail 1280 by 720")); }

describe("TekPix window", () => {
  it("opens on the welcome screen with the split-colour title, presets and the privacy line", async () => {
    await mount(mockApi());
    expect($(".tb-title .tek")?.textContent).toBe("Tek");
    expect($(".tb-title .pix")?.textContent).toBe("Pix");
    for (const l of ["YouTube Thumbnail 1280 by 720", "X Post 1200 by 675", "Instagram Square 1080 by 1080", "Instagram Portrait 1080 by 1350", "Story / Reel 1080 by 1920"]) expect(byLabel(l), l).toBeTruthy();
    expect(byText("span", "Custom size")).toBeTruthy();
    for (const t of ["Open image", "Paste from clipboard", "Open .tekpix"]) expect(byText("button", t), t).toBeTruthy();
    expect(document.body.textContent).toContain("Offline. Nothing leaves this computer.");
    for (const l of ["Settings", "About TekPix", "Minimize", "Maximize", "Close"]) expect(byLabel(l), l).toBeTruthy();
  });

  it("makes a YouTube canvas with every tool, the inspector tabs and the status bar", async () => {
    await youtube(mockApi());
    expect($(".statusbar")?.textContent).toContain("YouTube Thumbnail · 1280 × 720");
    expect($(".statusbar")?.textContent).toContain("Offline. Nothing leaves this computer.");
    expect($$(".rail-btn")).toHaveLength(13);
    for (const l of ["Select (V)", "Crop (C)", "Rotate / Straighten (R)", "Resize (S)", "Text (T)", "Rectangle (U)", "Ellipse (O)", "Line (L)", "Arrow (A)", "Numbered step (N)", "Soft blur (B)", "Pixelate (P)", "Redact (X)"]) expect(byLabel(l), l).toBeTruthy();
    expect($$(".inspector .tab").map((t) => t.textContent?.trim())).toEqual(["Adjust", "Filters", "Layers", "History"]);
    await key("x");
    expect(byLabel("Redact (X)")?.getAttribute("aria-pressed")).toBe("true");
    expect(document.body.textContent).toContain("Burned in when you export");
    await key("c");
    expect(byText("button", "Apply crop")).toBeTruthy();
    await key("Enter");
    expect($(".statusbar")?.textContent).toContain("800 × 720");
    await new Promise((r) => setTimeout(r, 1300));
    await settle();
    expect($(".statusbar")?.textContent).toMatch(/About \d+ KB as PNG/);
  });

  it("opens a photo, warns about its hidden location, adjusts, and undoes and redoes", async () => {
    await mount(mockApi());
    await click(byText("button", "Open image"));
    expect($(".statusbar")?.textContent).toContain("Photo · 1600 × 1000");
    expect(document.body.textContent).toContain("its GPS location");
    expect(document.body.textContent).toContain("None of that goes into your export");
    await setValue(byLabel("Brightness"), "40");
    expect([...editor().photos.values()][0].pipeline.adjust.brightness).toBe(40);
    await key("z", { ctrlKey: true });
    expect([...editor().photos.values()][0].pipeline.adjust.brightness).toBe(0);
    await key("y", { ctrlKey: true });
    expect([...editor().photos.values()][0].pipeline.adjust.brightness).toBe(40);
    await click(byText("button", "History"));
    expect($$(".hist").map((x) => x.textContent)).toEqual(["Open demo-photo.jpg", "Brightness"]);
    await click(byText("button", "Filters"));
    expect($$(".look")).toHaveLength(11);
    await click(byText("button", /Ember Glow/));
    expect(byText("span", "Strength")).toBeTruthy();
  });

  it("exports with metadata stripping always on, a target size, and copy", async () => {
    const api = mockApi();
    const exp = vi.spyOn(api, "exportImage");
    const copy = vi.spyOn(api, "copyImage");
    await youtube(api);
    await key("e", { ctrlKey: true });
    const strip = byLabel("Strip EXIF and GPS metadata") as HTMLInputElement;
    expect(strip.checked).toBe(true);
    expect(strip.disabled).toBe(true);
    expect(document.body.textContent).toContain("Always on");
    expect($$('[role="radio"]').map((b) => b.textContent)).toEqual(["PNG", "JPG", "WebP", "AVIF"]);
    expect((byText("label", "Aim for a file size")?.querySelector("input") as HTMLInputElement).disabled).toBe(true);
    await click(byText("button", "JPG"));
    expect(byLabel("Quality")).toBeTruthy();
    await click(byText("label", "Aim for a file size")?.querySelector("input") ?? null);
    await setValue(byLabel("Target KB"), "150");
    await settle(450);
    expect($(".estimate")?.textContent).toMatch(/About \d+ KB/);
    await click(byText("button", "Export to File"));
    expect(exp).toHaveBeenCalledTimes(1);
    const [, regions, options, path] = exp.mock.calls[0];
    expect(path).toBe("YouTube Thumbnail.jpg");
    expect(options).toMatchObject({ format: "jpg", targetKb: 150 });
    expect(regions).toHaveLength(1);
    expect($(".modal")).toBeNull();
    await key("C", { ctrlKey: true, shiftKey: true });
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it("has Ember by default, switches to Jungle, and keeps the update reminder off", async () => {
    const api = mockApi();
    const set = vi.spyOn(api, "setSettings");
    await mount(api);
    await click(byLabel("Settings"));
    expect(byText("button", "AaEmber")?.getAttribute("aria-pressed")).toBe("true");
    const reminder = byText("label", /Remind me to check for updates/)?.querySelector("input") as HTMLInputElement;
    expect(reminder.checked).toBe(false);
    await click(byText("button", "AaJungle"));
    expect(document.documentElement.style.getPropertyValue("--button")).toBe("#00ff7f");
    expect(set.mock.calls.at(-1)![0].theme).toBe("jungle");
    for (const l of ["Text colour", "Accent colour", "Background colour", "Buttons colour", "Default format", "Default quality"]) expect(byLabel(l), l).toBeTruthy();
  });

  it("opens About links only after a confirm, and only TekPix's own", async () => {
    const api = mockApi();
    const ext = vi.spyOn(api, "openExternal");
    await mount(api);
    await click(byLabel("About TekPix"));
    expect(document.body.textContent).toContain("Version 0.1.1");
    expect(byText("button", "Check for updates")).toBeNull();
    await click(byText("button", "GitHub"));
    expect(ext).not.toHaveBeenCalled();
    expect($('[data-testid="confirm-url"]')?.textContent).toBe(LINKS.github);
    await click(byText("button", "Open in browser"));
    expect(ext).toHaveBeenCalledWith(LINKS.github);
    await click(byText("button", "overseer.ae"));
    await click(byText("button", "Cancel"));
    expect(ext).toHaveBeenCalledTimes(1);
  });

  it("offers the releases page at start-up only when the reminder is on", async () => {
    await mount(mockApi({ updateCheck: true }));
    expect(byText("button", "Open releases page…")).toBeTruthy();
    await click(byText("button", "Open releases page…"));
    expect($('[data-testid="confirm-url"]')?.textContent).toBe(LINKS.releases);
  });

  it("runs commands from the Ctrl+K palette", async () => {
    await youtube(mockApi());
    await key("k", { ctrlKey: true });
    expect(byLabel("Command palette")).toBeTruthy();
    const input = byLabel("Command") as HTMLInputElement;
    await setValue(input, "export");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await settle();
    expect(byText("h2", "Export")).toBeTruthy();
  });

  it("saves a .tekpix project and asks before throwing away changes", async () => {
    const api = mockApi();
    const save = vi.spyOn(api, "saveProject");
    const ask = vi.spyOn(api, "ask").mockResolvedValue(false);
    await mount(api);
    await click(byText("button", "Open image"));
    await act(async () => editor().addText());
    await settle();
    expect($(".tb-dirty")).toBeTruthy();
    await key("n", { ctrlKey: true });
    expect(ask).toHaveBeenCalled();
    expect($(".statusbar")).toBeTruthy();
    await key("s", { ctrlKey: true });
    expect(save).toHaveBeenCalledTimes(1);
    const [path, project] = save.mock.calls[0];
    expect(path).toBe("demo-photo.tekpix");
    expect(project).toMatchObject({ format: "tekpix", version: 1, preset: "photo" });
    expect(project.images).toHaveLength(1);
    expect((project.layers as { objects: unknown[] }).objects).toHaveLength(2);
    expect($(".tb-dirty")).toBeNull();
  });

  it("brings in a pasted picture", async () => {
    const api = mockApi();
    const bytes = vi.spyOn(api, "openImageBytes");
    await mount(api);
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const ev = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(ev, "clipboardData", { value: { items: [{ type: "image/png", getAsFile: () => file }] } });
    await act(async () => { window.dispatchEvent(ev); });
    await settle(80);
    expect(bytes).toHaveBeenCalledWith("shot.png", expect.any(Uint8Array));
    expect($(".statusbar")?.textContent).toContain("Photo · 1280 × 720");
  });

  it("hides and deletes layers from the Layers tab", async () => {
    await mount(mockApi());
    await click(byText("button", "Open image"));
    await click(byText("button", "Layers"));
    expect($$(".layer")).toHaveLength(1);
    await click(byLabel("Hide"));
    expect($(".layer.hidden")).toBeTruthy();
    await click(byLabel("Delete layer"));
    expect($$(".layer")).toHaveLength(0);
  });
});
