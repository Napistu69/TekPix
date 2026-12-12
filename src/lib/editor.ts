// The canvas: a thin layer over Fabric.js 7. It owns the artboard (size, background,
// zoom and pan), the drawing tools, photo layers (whose pixels come from Rust), live previews
// of blur / pixelate / redact boxes, snapshots for undo, and the final full-size render that
// is handed to Rust for encoding. Region boxes are never drawn into the export render: Rust
// burns them into the finished pixels, so what is under a Redact box is really gone.
import { Canvas, Circle, Ellipse, FabricImage, FabricObject, Group, IText, Line, Polygon, Rect, Shadow, classRegistry, util } from "fabric";
import type { Api } from "./api";
import { arrowPolygon, centredBox, clipBox, dragBox, fitScale, nextStep, nextZoom, type Box, type Pt } from "./geometry";
import { normalizePipeline, outputSize } from "./pipeline";
import { pixelateData } from "./effects";
import type { Bitmap, OpenedImage, Pipeline, Region, RegionKind } from "./types";

export type Tool = "select" | "crop" | "rotate" | "resize" | "text" | "rect" | "ellipse" | "line" | "arrow" | "step" | "blur" | "pixelate" | "redact";
export type ObjKind = "photo" | "text" | "rect" | "ellipse" | "line" | "arrow" | "step" | "blur" | "pixelate" | "redact";
export const EFFECTS: RegionKind[] = ["blur", "pixelate", "redact"];
export const DRAG_TOOLS: Tool[] = ["rect", "ellipse", "line", "arrow", "blur", "pixelate", "redact"];
export const PREVIEW_MAX = 2048;
const PROPS = ["tpId", "tpKind", "tpName", "tpStep", "tpEl", "tpStrength", "tpBase", "tpLocked", "lockMovementX", "lockMovementY", "lockScalingX", "lockScalingY", "lockRotation", "selectable", "evented", "hasControls"];

declare module "fabric" {
  interface FabricObject {
    tpId?: string; tpKind?: ObjKind; tpName?: string; tpStep?: number; tpEl?: string; tpStrength?: number; tpBase?: boolean; tpLocked?: boolean; tpGuide?: boolean;
  }
}

/** A photo layer. Its pixels live in Rust; the canvas holds a preview, referenced by key. */
export class PhotoObject extends FabricImage {
  static type = "TekPixPhoto";
  getSrc(): string { return "tekpix:" + (this.tpEl ?? ""); }
}
classRegistry.setClass(PhotoObject);

export interface ToolStyle {
  color: string; fill: string | null; strokeWidth: number;
  fontFamily: string; fontSize: number; fontWeight: number; outline: string | null; outlineWidth: number; shadow: boolean;
  redactColor: string; effectStrength: number;
}
export const DEFAULT_STYLE: ToolStyle = {
  color: "#E5573B", fill: null, strokeWidth: 8,
  fontFamily: "Segoe UI", fontSize: 96, fontWeight: 900, outline: "#000000", outlineWidth: 6, shadow: true,
  redactColor: "#000000", effectStrength: 14,
};
export const TEXT_FONTS = ["Segoe UI", "Arial", "Impact", "Georgia", "Verdana", "Trebuchet MS", "Tahoma", "Consolas", "Comic Sans MS", "Times New Roman"];

export interface PhotoState { source: string; pipeline: Pipeline; width: number; height: number; name: string }
export interface Doc { width: number; height: number; background: string }
export interface Snapshot { doc: Doc; objects: Record<string, unknown>[]; photos: Record<string, PhotoState> }
export interface LayerInfo { id: string; kind: ObjKind; name: string; visible: boolean; locked: boolean; selected: boolean }

export interface EditorEvents {
  change(label: string): void;
  select(): void;
  view(): void;
  toolDone(): void;
  error(msg: string): void;
}

const KIND_NAMES: Record<ObjKind, string> = { photo: "Photo", text: "Text", rect: "Rectangle", ellipse: "Ellipse", line: "Line", arrow: "Arrow", step: "Step", blur: "Soft blur", pixelate: "Pixelate", redact: "Redact" };
let idSeq = 0;
const newId = () => "L" + Date.now().toString(36) + (idSeq++).toString(36);

export function bitmapToCanvas(b: Bitmap): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = b.width; c.height = b.height;
  const ctx = c.getContext("2d");
  if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(b.rgba), b.width, b.height), 0, 0);
  return c;
}

export function layerName(o: FabricObject): string {
  if (o.tpName) return o.tpName;
  const k = o.tpKind ?? "rect";
  if (k === "text" && o instanceof IText) return (o.text || "Text").replace(/\s+/g, " ").slice(0, 28);
  if (k === "step") return "Step " + (o.tpStep ?? "");
  return KIND_NAMES[k];
}

export class Editor {
  canvas: Canvas;
  doc: Doc = { width: 1280, height: 720, background: "#ffffff" };
  tool: Tool = "select";
  style: ToolStyle = { ...DEFAULT_STYLE };
  photos = new Map<string, PhotoState>();
  private elements = new Map<string, HTMLCanvasElement>();
  private elSeq = 0;
  private exporting = false;
  private drawing: { start: Pt; obj: FabricObject } | null = null;
  private cropGuide: Rect | null = null;
  private renderSeq = new Map<string, number>();
  private panning: { x: number; y: number } | null = null;
  spaceDown = false;
  autoFit = true;
  private ro: ResizeObserver | null = null;

  constructor(el: HTMLCanvasElement, private host: HTMLElement, private api: Api, private ev: EditorEvents) {
    this.canvas = new Canvas(el, { preserveObjectStacking: true, uniformScaling: true, stopContextMenu: true, fireMiddleClick: true, controlsAboveOverlay: true, backgroundColor: "" });
    const c = this.canvas;
    c.on("before:render", ({ ctx }) => this.drawArtboard(ctx));
    c.on("after:render", ({ ctx }) => this.drawEffects(ctx));
    c.on("object:modified", (e) => { if (!e.target?.tpGuide) this.ev.change("Move or resize"); });
    c.on("text:editing:exited", () => this.ev.change("Edit text"));
    c.on("selection:created", () => this.ev.select());
    c.on("selection:updated", () => this.ev.select());
    c.on("selection:cleared", () => { if (this.cropGuide) c.setActiveObject(this.cropGuide); this.ev.select(); });
    c.on("mouse:down", (e) => this.down(e.e as MouseEvent, e.scenePoint, e.viewportPoint));
    c.on("mouse:move", (e) => this.move(e.e as MouseEvent, e.scenePoint, e.viewportPoint));
    c.on("mouse:up", () => this.up());
    c.on("mouse:wheel", (e) => this.wheel(e.e as WheelEvent));
    this.ro = new ResizeObserver(() => this.resizeToHost());
    this.ro.observe(host);
    this.resizeToHost();
  }

  dispose(): void {
    this.ro?.disconnect();
    void this.canvas.dispose();
  }

  // ---------- view ----------

  resizeToHost(): void {
    const r = this.host.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    this.canvas.setDimensions({ width: Math.floor(r.width), height: Math.floor(r.height) });
    if (this.autoFit) this.fit(); else this.canvas.requestRenderAll();
  }

  get zoom(): number { return this.canvas.getZoom(); }

  fit(): void {
    const W = this.canvas.getWidth(), H = this.canvas.getHeight();
    const z = Math.max(0.02, Math.min((W - 56) / this.doc.width, (H - 56) / this.doc.height));
    this.canvas.setViewportTransform([z, 0, 0, z, (W - this.doc.width * z) / 2, (H - this.doc.height * z) / 2]);
    this.autoFit = true;
    this.ev.view();
  }

  setZoom(z: number, at?: { x: number; y: number }): void {
    const W = this.canvas.getWidth(), H = this.canvas.getHeight();
    const p = at ?? { x: W / 2, y: H / 2 };
    const old = this.canvas.viewportTransform;
    const zz = Math.min(8, Math.max(0.02, z));
    const sx = (p.x - old[4]) / old[0], sy = (p.y - old[5]) / old[3];
    this.canvas.setViewportTransform([zz, 0, 0, zz, p.x - sx * zz, p.y - sy * zz]);
    this.autoFit = false;
    this.ev.view();
  }

  zoomStep(dir: 1 | -1): void { this.setZoom(nextZoom(this.zoom, dir)); }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const r = this.canvas.upperCanvasEl.getBoundingClientRect();
      this.setZoom(this.zoom * Math.pow(0.999, e.deltaY), { x: e.clientX - r.left, y: e.clientY - r.top });
    } else {
      const v = [...this.canvas.viewportTransform] as typeof this.canvas.viewportTransform;
      v[4] -= e.shiftKey ? e.deltaY : e.deltaX;
      v[5] -= e.shiftKey ? 0 : e.deltaY;
      this.canvas.setViewportTransform(v);
      this.autoFit = false;
    }
  }

  /** Checkerboard (transparency) or the background colour under the artboard. */
  private drawArtboard(ctx: CanvasRenderingContext2D): void {
    if (this.exporting) return;
    const v = this.canvas.viewportTransform;
    ctx.save();
    ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 24 / v[0];
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, this.doc.width, this.doc.height);
    ctx.shadowColor = "transparent";
    if (this.doc.background === "transparent") {
      const s = 12 / v[0];
      ctx.fillStyle = "#d8d8d8";
      for (let y = 0, row = 0; y < this.doc.height; y += s, row++) {
        for (let x = (row % 2) * s; x < this.doc.width; x += 2 * s) ctx.fillRect(x, y, Math.min(s, this.doc.width - x), Math.min(s, this.doc.height - y));
      }
    } else {
      ctx.fillStyle = this.doc.background;
      ctx.fillRect(0, 0, this.doc.width, this.doc.height);
    }
    ctx.restore();
  }

  /** Live previews of region boxes on the finished picture, as Rust will burn them in. */
  private drawEffects(ctx: CanvasRenderingContext2D): void {
    if (this.exporting) return;
    const v = this.canvas.viewportTransform;
    const dpr = this.canvas.getRetinaScaling();
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const regions = this.regionObjects();
    for (const { r } of regions) {
      const x0 = Math.max(0, Math.floor((r.x * v[0] + v[4]) * dpr)), y0 = Math.max(0, Math.floor((r.y * v[3] + v[5]) * dpr));
      const x1 = Math.min(cw, Math.ceil(((r.x + r.w) * v[0] + v[4]) * dpr)), y1 = Math.min(ch, Math.ceil(((r.y + r.h) * v[3] + v[5]) * dpr));
      const w = x1 - x0, h = y1 - y0;
      if (w <= 0 || h <= 0) continue;
      const k = v[0] * dpr;
      if (r.kind === "redact") {
        ctx.fillStyle = r.color ?? "#000000";
        ctx.fillRect(x0, y0, w, h);
      } else if (r.kind === "pixelate") {
        const block = Math.max(2, Math.round((r.strength >= 2 ? r.strength : Math.max(10, Math.min(r.w, r.h) / 8)) * k));
        const img = ctx.getImageData(x0, y0, w, h);
        pixelateData(img, block);
        ctx.putImageData(img, x0, y0);
      } else {
        const sigma = (r.strength >= 1 ? r.strength : Math.max(8, Math.min(r.w, r.h) / 6)) * k;
        const pad = Math.ceil(sigma * 2);
        const sx = Math.max(0, x0 - pad), sy = Math.max(0, y0 - pad), sw = Math.min(cw, x1 + pad) - sx, sh = Math.min(ch, y1 + pad) - sy;
        const tmp = document.createElement("canvas");
        tmp.width = sw; tmp.height = sh;
        const t = tmp.getContext("2d");
        if (t) {
          t.filter = "blur(" + sigma.toFixed(1) + "px)";
          t.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
          ctx.drawImage(tmp, x0 - sx, y0 - sy, w, h, x0, y0, w, h);
        }
      }
    }
    // Outlines so the boxes can be found again (never exported).
    for (const { o, r } of regions) {
      const x = (r.x * v[0] + v[4]) * dpr, y = (r.y * v[3] + v[5]) * dpr;
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = this.canvas.getActiveObjects().includes(o) ? "#E5573B" : "rgba(217, 164, 65, 0.9)";
      ctx.strokeRect(x, y, r.w * v[0] * dpr, r.h * v[3] * dpr);
      ctx.setLineDash([]);
      ctx.font = 11 * dpr + "px Segoe UI, sans-serif";
      ctx.fillStyle = "rgba(217, 164, 65, 0.95)";
      ctx.fillText(KIND_NAMES[o.tpKind ?? "redact"], x + 4 * dpr, y - 4 * dpr);
    }
    // Dim everything outside the artboard.
    ctx.fillStyle = "rgba(10, 5, 3, 0.55)";
    const ax = v[4] * dpr, ay = v[5] * dpr, aw = this.doc.width * v[0] * dpr, ah = this.doc.height * v[3] * dpr;
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.rect(ax, ay, aw, ah);
    ctx.fill("evenodd");
    ctx.restore();
  }

  // ---------- objects ----------

  private objects(): FabricObject[] {
    return this.canvas.getObjects().filter((o) => !o.tpGuide);
  }

  private find(id: string): FabricObject | undefined {
    return this.objects().find((o) => o.tpId === id);
  }

  private regionObjects(): { o: FabricObject; r: Region }[] {
    return this.objects().filter((o) => o.visible && EFFECTS.includes(o.tpKind as RegionKind)).map((o) => ({ o, r: this.regionOf(o) }));
  }

  private regionOf(o: FabricObject): Region {
    const kind = o.tpKind as RegionKind;
    return { kind, x: o.left ?? 0, y: o.top ?? 0, w: (o.width ?? 0) * (o.scaleX ?? 1), h: (o.height ?? 0) * (o.scaleY ?? 1), strength: o.tpStrength ?? 0, color: kind === "redact" ? String(o.fill ?? "#000000") : null };
  }

  /** Every visible region, in picture pixels, clipped to the canvas. */
  regions(): Region[] {
    return this.regionObjects().map(({ r }) => r).map((r) => { const b = clipBox({ left: r.x, top: r.y, width: r.w, height: r.h }, this.doc.width, this.doc.height); return b ? { ...r, x: b.left, y: b.top, w: b.width, h: b.height } : null; }).filter((r): r is Region => r !== null);
  }

  private add(o: FabricObject, kind: ObjKind, select = true): FabricObject {
    o.tpId = newId();
    o.tpKind = kind;
    this.canvas.add(o);
    if (select) this.canvas.setActiveObject(o);
    return o;
  }

  private stash(el: HTMLCanvasElement): string {
    const key = "e" + this.elSeq++;
    this.elements.set(key, el);
    // Keep memory small: previews can always be rendered again from the original.
    if (this.elements.size > 12) {
      const used = new Set(this.objects().map((o) => o.tpEl));
      for (const k of this.elements.keys()) { if (this.elements.size <= 12) break; if (!used.has(k)) this.elements.delete(k); }
    }
    return key;
  }

  /** Place a photo. "cover" fills the canvas (cropping the edges), "contain" fits inside. */
  addPhoto(opened: OpenedImage, bmp: Bitmap, mode: "cover" | "contain", base: boolean, pipeline?: Pipeline): string {
    const p = normalizePipeline(pipeline);
    const [nw, nh] = outputSize(p, opened.width, opened.height);
    const el = bitmapToCanvas(bmp);
    const s = fitScale(nw, nh, this.doc.width, this.doc.height, mode);
    const img = new PhotoObject(el, { originX: "left", originY: "top" });
    img.set({ scaleX: (s * nw) / el.width, scaleY: (s * nh) / el.height, left: (this.doc.width - nw * s) / 2, top: (this.doc.height - nh * s) / 2 });
    img.tpEl = this.stash(el);
    img.tpBase = base;
    img.tpName = opened.name;
    const o = this.add(img, "photo");
    if (base) this.canvas.sendObjectToBack(o);
    this.photos.set(o.tpId!, { source: opened.id, pipeline: p, width: opened.width, height: opened.height, name: opened.name });
    this.canvas.requestRenderAll();
    return o.tpId!;
  }

  /** The photo the Adjust, Filters and Rotate tools work on: the selected one, else the base. */
  targetPhoto(): string | null {
    const a = this.canvas.getActiveObject();
    if (a?.tpKind === "photo" && a.tpId) return a.tpId;
    const all = this.objects().filter((o) => o.tpKind === "photo");
    return (all.find((o) => o.tpBase) ?? all[0])?.tpId ?? null;
  }

  /** Re-render a photo from its original with a new pipeline (newest request wins). */
  async setPipeline(id: string, pipeline: Pipeline): Promise<void> {
    const st = this.photos.get(id);
    const o = this.find(id) as PhotoObject | undefined;
    if (!st || !o) return;
    const p = normalizePipeline(pipeline);
    const [ow, oh] = outputSize(st.pipeline, st.width, st.height);
    const [nw, nh] = outputSize(p, st.width, st.height);
    st.pipeline = p;
    const seq = (this.renderSeq.get(id) ?? 0) + 1;
    this.renderSeq.set(id, seq);
    let bmp: Bitmap;
    try {
      bmp = await this.api.renderImage(st.source, p, null, null, PREVIEW_MAX);
    } catch (e) {
      this.ev.error(String(e));
      return;
    }
    if (this.renderSeq.get(id) !== seq) return;
    const el = bitmapToCanvas(bmp);
    const center = o.getCenterPoint();
    const k = o.getScaledWidth() / ow; // display pixels per original pixel
    const geometryChanged = nw !== ow || nh !== oh;
    o.setElement(el);
    o.tpEl = this.stash(el);
    if (geometryChanged && o.tpBase) {
      const s = fitScale(nw, nh, this.doc.width, this.doc.height, "cover");
      o.set({ scaleX: (s * nw) / el.width, scaleY: (s * nh) / el.height, left: (this.doc.width - nw * s) / 2, top: (this.doc.height - nh * s) / 2, angle: 0 });
    } else {
      o.set({ scaleX: (k * nw) / el.width, scaleY: (k * nh) / el.height });
      o.setPositionByOrigin(center, "center", "center");
    }
    o.setCoords();
    this.canvas.requestRenderAll();
  }

  /** Make the canvas the photo's own size (for "Open image" documents after a turn or crop). */
  fitDocToPhoto(id: string): void {
    const st = this.photos.get(id);
    const o = this.find(id);
    if (!st || !o) return;
    const [nw, nh] = outputSize(st.pipeline, st.width, st.height);
    this.doc = { ...this.doc, width: nw, height: nh };
    o.set({ left: 0, top: 0, angle: 0, scaleX: nw / (o.width ?? nw), scaleY: nh / (o.height ?? nh) });
    o.setCoords();
    this.fit();
  }

  addText(at: Pt, text = "Your text"): void {
    const s = this.style;
    const t = new IText(text, {
      left: at.x, top: at.y, originX: "left", originY: "top", fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight,
      fill: s.color, stroke: s.outline ?? undefined, strokeWidth: s.outline ? s.outlineWidth : 0, paintFirst: "stroke", strokeLineJoin: "round",
      shadow: s.shadow ? new Shadow({ color: "rgba(0,0,0,0.55)", blur: 18, offsetX: 4, offsetY: 6 }) : null,
    });
    this.add(t, "text");
    t.enterEditing();
    t.selectAll();
    this.ev.change("Add text");
  }

  addStep(at: Pt): void {
    const n = nextStep(this.objects().filter((o) => o.tpKind === "step").map((o) => o.tpStep ?? 0));
    const r = Math.max(22, Math.round(this.doc.width / 40));
    const circle = new Circle({ radius: r, fill: this.style.color, stroke: "#ffffff", strokeWidth: Math.max(3, r / 8), originX: "center", originY: "center", left: 0, top: 0 });
    const label = new IText(String(n), { fontFamily: "Segoe UI", fontWeight: 800, fontSize: r * 1.15, fill: "#ffffff", originX: "center", originY: "center", left: 0, top: r * 0.04, editable: false });
    const g = new Group([circle, label], { left: at.x - r, top: at.y - r, originX: "left", originY: "top", shadow: new Shadow({ color: "rgba(0,0,0,0.4)", blur: 10, offsetX: 2, offsetY: 3 }) });
    g.tpStep = n;
    this.add(g, "step");
    this.ev.change("Add step " + n);
  }

  // ---------- drawing tools ----------

  setTool(t: Tool): void {
    if (this.cropGuide && t !== "crop") this.cancelCrop();
    this.tool = t;
    const drawing = DRAG_TOOLS.includes(t) || t === "text" || t === "step";
    this.canvas.selection = !drawing;
    this.canvas.defaultCursor = drawing ? "crosshair" : "default";
    for (const o of this.objects()) o.evented = !drawing && !o.tpLocked;
    if (drawing) this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
  }

  private down(e: MouseEvent, p: Pt, vp: Pt): void {
    if (e.button === 1 || this.spaceDown) {
      this.panning = { x: vp.x, y: vp.y };
      return;
    }
    if (this.tool === "text") { this.addText(p); this.ev.toolDone(); return; }
    if (this.tool === "step") { this.addStep(p); return; }
    if (!DRAG_TOOLS.includes(this.tool)) return;
    const s = this.style;
    let obj: FabricObject;
    switch (this.tool) {
      case "rect": obj = new Rect({ left: p.x, top: p.y, width: 1, height: 1, fill: s.fill ?? "transparent", stroke: s.color, strokeWidth: s.strokeWidth, strokeUniform: true, rx: 6, ry: 6 }); break;
      case "ellipse": obj = new Ellipse({ left: p.x, top: p.y, rx: 1, ry: 1, fill: s.fill ?? "transparent", stroke: s.color, strokeWidth: s.strokeWidth, strokeUniform: true }); break;
      case "line": obj = new Line([p.x, p.y, p.x + 1, p.y + 1], { stroke: s.color, strokeWidth: s.strokeWidth, strokeLineCap: "round" }); break;
      case "arrow": obj = new Polygon([p, { x: p.x + 1, y: p.y }, { x: p.x, y: p.y + 1 }], { fill: s.color }); break;
      default: {
        const kind = this.tool as RegionKind;
        obj = new Rect({ left: p.x, top: p.y, width: 1, height: 1, fill: kind === "redact" ? s.redactColor : "rgba(0,0,0,0)", strokeWidth: 0, lockRotation: true, objectCaching: false });
        obj.setControlsVisibility({ mtr: false });
        obj.tpStrength = kind === "redact" ? 0 : s.effectStrength;
      }
    }
    obj.set({ originX: "left", originY: "top", selectable: false, evented: false });
    this.canvas.add(obj);
    obj.tpKind = this.tool as ObjKind;
    this.drawing = { start: p, obj };
  }

  private move(e: MouseEvent, p: Pt, vp: Pt): void {
    if (this.panning) {
      const v = [...this.canvas.viewportTransform] as typeof this.canvas.viewportTransform;
      v[4] += vp.x - this.panning.x;
      v[5] += vp.y - this.panning.y;
      this.panning = { x: vp.x, y: vp.y };
      this.canvas.setViewportTransform(v);
      this.autoFit = false;
      return;
    }
    if (!this.drawing) return;
    const { start, obj } = this.drawing;
    const b = dragBox(start, p, e.shiftKey && (this.tool === "rect" || this.tool === "ellipse") ? 1 : null);
    if (obj instanceof Line) {
      obj.set({ x2: p.x, y2: p.y });
    } else if (this.tool === "arrow") {
      const pts = arrowPolygon(start, p, Math.max(4, this.style.strokeWidth));
      if (pts.length) {
        const fresh = new Polygon(pts, { fill: this.style.color });
        obj.set({ points: fresh.points, left: fresh.left, top: fresh.top, width: fresh.width, height: fresh.height, pathOffset: fresh.pathOffset });
      }
    } else if (obj instanceof Ellipse) {
      obj.set({ left: b.left, top: b.top, rx: b.width / 2, ry: b.height / 2 });
    } else {
      obj.set({ left: b.left, top: b.top, width: b.width, height: b.height });
    }
    obj.setCoords();
    this.canvas.requestRenderAll();
  }

  private up(): void {
    if (this.panning) { this.panning = null; return; }
    if (!this.drawing) return;
    const { obj } = this.drawing;
    this.drawing = null;
    const tiny = (obj.width ?? 0) * (obj.scaleX ?? 1) < 4 && (obj.height ?? 0) * (obj.scaleY ?? 1) < 4;
    if (tiny) { this.canvas.remove(obj); this.canvas.requestRenderAll(); return; }
    const kind = obj.tpKind!;
    obj.tpId = newId();
    obj.set({ selectable: true, evented: true });
    obj.setCoords();
    this.ev.toolDone();
    this.canvas.setActiveObject(obj);
    this.canvas.requestRenderAll();
    this.ev.change("Add " + KIND_NAMES[kind].toLowerCase());
  }

  /** Apply style changes to the current tool and the selected objects. */
  applyStyle(partial: Partial<ToolStyle>): boolean {
    this.style = { ...this.style, ...partial };
    const s = this.style;
    let touched = false;
    for (const o of this.canvas.getActiveObjects()) {
      touched = true;
      switch (o.tpKind) {
        case "text":
          o.set({ fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, fill: s.color, stroke: s.outline ?? undefined, strokeWidth: s.outline ? s.outlineWidth : 0, shadow: s.shadow ? new Shadow({ color: "rgba(0,0,0,0.55)", blur: 18, offsetX: 4, offsetY: 6 }) : null } as Partial<IText>);
          break;
        case "rect": case "ellipse": o.set({ stroke: s.color, strokeWidth: s.strokeWidth, fill: s.fill ?? "transparent" }); break;
        case "line": o.set({ stroke: s.color, strokeWidth: s.strokeWidth }); break;
        case "arrow": o.set({ fill: s.color }); break;
        case "step": (o as Group).getObjects()[0]?.set({ fill: s.color }); o.set("dirty", true); break;
        case "redact": o.set({ fill: s.redactColor }); break;
        case "blur": case "pixelate": o.tpStrength = s.effectStrength; break;
        default: touched = false;
      }
    }
    this.canvas.requestRenderAll();
    return touched;
  }

  // ---------- crop and resize the canvas ----------

  startCrop(ratio: number | null): void {
    this.cancelCrop();
    const b = centredBox(this.doc.width, this.doc.height, ratio);
    const g = new Rect({ left: b.left, top: b.top, width: b.width, height: b.height, originX: "left", originY: "top", fill: "rgba(255,255,255,0.04)", stroke: "#D9A441", strokeWidth: 2, strokeDashArray: [10, 6], strokeUniform: true, lockRotation: true, cornerColor: "#D9A441", cornerStrokeColor: "#1b0d08", transparentCorners: false, cornerSize: 14, objectCaching: false });
    g.tpGuide = true;
    g.setControlsVisibility({ mtr: false, mt: !ratio, mb: !ratio, ml: !ratio, mr: !ratio });
    this.cropGuide = g;
    for (const o of this.objects()) o.evented = false;
    this.canvas.add(g);
    this.canvas.setActiveObject(g);
    this.canvas.requestRenderAll();
  }

  cropBox(): Box | null {
    const g = this.cropGuide;
    if (!g) return null;
    const b = { left: Math.round(g.left ?? 0), top: Math.round(g.top ?? 0), width: Math.round((g.width ?? 0) * (g.scaleX ?? 1)), height: Math.round((g.height ?? 0) * (g.scaleY ?? 1)) };
    return clipBox(b, this.doc.width, this.doc.height);
  }

  applyCrop(): boolean {
    const b = this.cropBox();
    this.cancelCrop();
    if (!b || b.width < 8 || b.height < 8) return false;
    for (const o of this.objects()) { o.set({ left: (o.left ?? 0) - b.left, top: (o.top ?? 0) - b.top }); o.setCoords(); }
    this.doc = { ...this.doc, width: b.width, height: b.height };
    this.fit();
    this.ev.change("Crop to " + b.width + " x " + b.height);
    return true;
  }

  cancelCrop(): void {
    if (!this.cropGuide) return;
    const g = this.cropGuide;
    this.cropGuide = null;
    this.canvas.remove(g);
    for (const o of this.objects()) o.evented = !o.tpLocked;
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
  }

  get cropping(): boolean { return this.cropGuide !== null; }

  /** New canvas size. With `scale`, everything on it is scaled to match. */
  resizeDoc(width: number, height: number, scale: boolean): void {
    const kx = width / this.doc.width, ky = height / this.doc.height;
    if (scale) {
      for (const o of this.objects()) {
        o.set({ left: (o.left ?? 0) * kx, top: (o.top ?? 0) * ky, scaleX: (o.scaleX ?? 1) * kx, scaleY: (o.scaleY ?? 1) * ky });
        if (EFFECTS.includes(o.tpKind as RegionKind) && o.tpStrength) o.tpStrength = Math.max(1, o.tpStrength * Math.min(kx, ky));
        o.setCoords();
      }
    }
    this.doc = { ...this.doc, width, height };
    this.fit();
    this.ev.change("Resize to " + width + " x " + height);
  }

  setBackground(bg: string): void {
    this.doc = { ...this.doc, background: bg };
    this.canvas.requestRenderAll();
  }

  /** Fit or fill the target photo into the canvas. */
  placePhoto(id: string, mode: "cover" | "contain"): void {
    const o = this.find(id);
    const st = this.photos.get(id);
    if (!o || !st) return;
    const [nw, nh] = outputSize(st.pipeline, st.width, st.height);
    const s = fitScale(nw, nh, this.doc.width, this.doc.height, mode);
    o.set({ angle: 0, scaleX: (s * nw) / (o.width ?? 1), scaleY: (s * nh) / (o.height ?? 1), left: (this.doc.width - nw * s) / 2, top: (this.doc.height - nh * s) / 2 });
    o.setCoords();
    this.canvas.requestRenderAll();
    this.ev.change(mode === "cover" ? "Fill canvas" : "Fit inside");
  }

  // ---------- layers ----------

  layers(): LayerInfo[] {
    const active = new Set(this.canvas.getActiveObjects());
    return this.objects().slice().reverse().map((o) => ({ id: o.tpId ?? "", kind: o.tpKind ?? "rect", name: layerName(o), visible: o.visible !== false, locked: !!o.tpLocked, selected: active.has(o) }));
  }

  selectLayer(id: string): void {
    const o = this.find(id);
    if (!o || o.tpLocked || this.cropGuide) return;
    if (this.tool !== "select") this.setTool("select");
    this.canvas.setActiveObject(o);
    this.canvas.requestRenderAll();
    this.ev.select();
  }

  moveLayer(id: string, dir: 1 | -1): void {
    const o = this.find(id);
    if (!o) return;
    if (dir > 0) this.canvas.bringObjectForward(o); else this.canvas.sendObjectBackwards(o);
    this.canvas.requestRenderAll();
    this.ev.change(dir > 0 ? "Bring forward" : "Send backward");
  }

  toggleVisible(id: string): void {
    const o = this.find(id);
    if (!o) return;
    o.visible = !o.visible;
    if (!o.visible) this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.ev.change(o.visible ? "Show layer" : "Hide layer");
  }

  toggleLock(id: string): void {
    const o = this.find(id);
    if (!o) return;
    const lock = !o.tpLocked;
    o.tpLocked = lock;
    o.set({ selectable: !lock, evented: !lock, lockMovementX: lock, lockMovementY: lock, lockScalingX: lock, lockScalingY: lock, lockRotation: lock || EFFECTS.includes(o.tpKind as RegionKind), hasControls: !lock });
    if (lock) this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.ev.change(lock ? "Lock layer" : "Unlock layer");
  }

  deleteSelected(): boolean {
    const sel = this.canvas.getActiveObjects().filter((o) => !o.tpGuide);
    const a = this.canvas.getActiveObject();
    if (!sel.length || (a instanceof IText && a.isEditing)) return false;
    this.canvas.discardActiveObject();
    for (const o of sel) { this.canvas.remove(o); if (o.tpId) this.photos.delete(o.tpId); }
    this.canvas.requestRenderAll();
    this.ev.change(sel.length > 1 ? "Delete " + sel.length + " layers" : "Delete " + layerName(sel[0]).toLowerCase());
    return true;
  }

  deleteLayer(id: string): void {
    const o = this.find(id);
    if (!o) return;
    this.canvas.discardActiveObject();
    this.canvas.remove(o);
    this.photos.delete(id);
    this.canvas.requestRenderAll();
    this.ev.change("Delete " + layerName(o).toLowerCase());
  }

  async duplicateSelected(): Promise<void> {
    const o = this.canvas.getActiveObject();
    if (!o || o.tpGuide || o.tpLocked || o.type === "activeselection") return;
    let copy: FabricObject;
    if (o instanceof PhotoObject) {
      const el = this.elements.get(o.tpEl ?? "") ?? (o.getElement() as HTMLCanvasElement);
      const { type: _t, src: _s, ...rest } = o.toObject(PROPS as never) as unknown as Record<string, unknown>;
      void _t; void _s;
      copy = new PhotoObject(el, rest as ConstructorParameters<typeof FabricImage>[1]);
    } else {
      copy = await o.clone(PROPS as never);
    }
    copy.set({ left: (o.left ?? 0) + 24, top: (o.top ?? 0) + 24 });
    const kind = o.tpKind ?? "rect";
    if (kind === "step") copy.tpStep = o.tpStep;
    this.add(copy, kind);
    if (o.tpId && this.photos.has(o.tpId)) this.photos.set(copy.tpId!, structuredClone(this.photos.get(o.tpId)!));
    this.canvas.requestRenderAll();
    this.ev.change("Duplicate " + layerName(o).toLowerCase());
  }

  nudge(dx: number, dy: number): boolean {
    const a = this.canvas.getActiveObject();
    if (!a || (a instanceof IText && a.isEditing) || a.tpLocked) return false;
    a.set({ left: (a.left ?? 0) + dx, top: (a.top ?? 0) + dy });
    a.setCoords();
    this.canvas.requestRenderAll();
    this.ev.change("Nudge");
    return true;
  }

  isEditingText(): boolean {
    const a = this.canvas.getActiveObject();
    return a instanceof IText && a.isEditing;
  }

  selectedKinds(): ObjKind[] {
    return [...new Set(this.canvas.getActiveObjects().map((o) => o.tpKind).filter((k): k is ObjKind => !!k))];
  }

  sources(): string[] {
    return [...new Set([...this.photos.values()].map((p) => p.source))];
  }

  // ---------- snapshots (undo, projects) ----------

  snapshot(): Snapshot {
    const photos: Record<string, PhotoState> = {};
    for (const [k, v] of this.photos) photos[k] = structuredClone(v);
    return { doc: { ...this.doc }, objects: this.objects().map((o) => o.toObject(PROPS) as Record<string, unknown>), photos };
  }

  async restore(s: Snapshot): Promise<void> {
    this.cancelCrop();
    this.canvas.discardActiveObject();
    const built: FabricObject[] = [];
    const missing: string[] = [];
    for (const obj of s.objects) {
      if (obj.type === PhotoObject.type) {
        let el = this.elements.get(String(obj.tpEl ?? ""));
        if (!el) {
          el = document.createElement("canvas");
          el.width = Math.max(1, Number(obj.width) || 1);
          el.height = Math.max(1, Number(obj.height) || 1);
          missing.push(String(obj.tpId));
        }
        const { type: _t, src: _s, ...rest } = obj;
        void _t; void _s;
        built.push(new PhotoObject(el, rest));
      } else {
        const [o] = await util.enlivenObjects<FabricObject>([obj]);
        built.push(o);
      }
    }
    this.canvas.remove(...this.canvas.getObjects());
    this.doc = { ...s.doc };
    this.photos = new Map(Object.entries(s.photos).map(([k, v]) => [k, structuredClone(v)]));
    for (const o of built) {
      if (o.tpLocked) o.set({ selectable: false, evented: false });
      this.canvas.add(o);
    }
    this.setTool(this.tool === "crop" ? "select" : this.tool);
    this.canvas.requestRenderAll();
    this.ev.select();
    // Photos whose preview was dropped from memory are drawn again from the originals.
    await Promise.all(missing.map((id) => { const p = this.photos.get(id); return p ? this.setPipeline(id, p.pipeline) : Promise.resolve(); }));
  }

  // ---------- the final picture ----------

  /**
   * Render the finished picture at full size, without region boxes (Rust burns those in).
   * With `exact`, each photo is first re-rendered by Rust at exactly its on-canvas size
   * (Lanczos3), so the export is as sharp as possible.
   */
  async renderFinal(exact: boolean): Promise<Bitmap> {
    const restore: (() => void)[] = [];
    if (exact) {
      for (const o of this.objects()) {
        if (!(o instanceof PhotoObject) || !o.visible || !o.tpId) continue;
        const st = this.photos.get(o.tpId);
        if (!st) continue;
        const w = Math.max(1, Math.round(o.getScaledWidth())), h = Math.max(1, Math.round(o.getScaledHeight()));
        if (w > 16384 || h > 16384) continue;
        const bmp = await this.api.renderImage(st.source, st.pipeline, w, h, null);
        const prev = { el: o.getElement(), scaleX: o.scaleX, scaleY: o.scaleY, width: o.width, height: o.height };
        o.setElement(bitmapToCanvas(bmp));
        o.set({ scaleX: 1, scaleY: 1 });
        restore.push(() => { o.setElement(prev.el); o.set({ scaleX: prev.scaleX, scaleY: prev.scaleY, width: prev.width, height: prev.height }); o.setCoords(); });
      }
    }
    const vpt = this.canvas.viewportTransform;
    const bg = this.canvas.backgroundColor;
    const active = this.canvas.getActiveObject();
    if (active instanceof IText && active.isEditing) active.exitEditing();
    this.exporting = true;
    try {
      this.canvas.viewportTransform = [1, 0, 0, 1, 0, 0];
      this.canvas.backgroundColor = this.doc.background === "transparent" ? "" : this.doc.background;
      const el = this.canvas.toCanvasElement(1, { left: 0, top: 0, width: this.doc.width, height: this.doc.height, filter: (x) => { const o = x as unknown as FabricObject; return !o.tpGuide && o.visible !== false && !EFFECTS.includes(o.tpKind as RegionKind); } });
      const ctx = el.getContext("2d");
      if (!ctx) throw new Error("This window cannot draw pictures.");
      const data = ctx.getImageData(0, 0, el.width, el.height);
      return { width: el.width, height: el.height, rgba: data.data };
    } finally {
      this.canvas.viewportTransform = vpt;
      this.canvas.backgroundColor = bg;
      this.exporting = false;
      for (const r of restore) r();
      this.canvas.calcViewportBoundaries();
      this.canvas.requestRenderAll();
    }
  }
}
