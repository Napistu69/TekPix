import { useEffect, useState } from "react";
import type { ObjKind, Tool, ToolStyle } from "../lib/editor";
import { TEXT_FONTS } from "../lib/editor";
import { CROP_RATIOS, clampSize } from "../lib/presets";
import type { Pipeline } from "../lib/types";
import { Icon } from "./Icon";

export interface ToolOptionsProps {
  tool: Tool;
  style: ToolStyle;
  selected: ObjKind[];
  doc: { width: number; height: number; background: string };
  photo: { pipeline: Pipeline; name: string } | null;
  onStyle(p: Partial<ToolStyle>): void;
  onCropRatio(r: number | null): void;
  onApplyCrop(): void;
  onCancelCrop(): void;
  onPipeline(p: Partial<Pipeline>, label: string, live?: boolean): void;
  onResize(w: number, h: number, scale: boolean): void;
  onBackground(bg: string): void;
  onPlace(mode: "cover" | "contain"): void;
  onFitToPhoto(): void;
}

function Color({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return <label className="opt"><span>{label}</span><input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
function Num({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange(v: number): void }) {
  return <label className="opt"><span>{label}</span><input type="number" aria-label={label} value={value} min={min} max={max} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }} /></label>;
}

/** The strip above the canvas: options for the current tool or the selected layer. */
export function ToolOptions(p: ToolOptionsProps) {
  const { tool, style: s, onStyle } = p;
  const kinds = new Set<string>(p.selected);
  const show = (k: string) => tool === k || (tool === "select" && kinds.has(k));
  const [ratio, setRatio] = useState("free");
  const [w, setW] = useState(String(p.doc.width));
  const [h, setH] = useState(String(p.doc.height));
  const [lock, setLock] = useState(true);
  const [scale, setScale] = useState(true);
  useEffect(() => { setW(String(p.doc.width)); setH(String(p.doc.height)); }, [p.doc.width, p.doc.height]);

  const parts: React.ReactNode[] = [];
  if (tool === "crop") {
    parts.push(
      <div key="crop" className="opt-group" role="group" aria-label="Crop shape">
        {CROP_RATIOS.map((r) => <button key={r.id} className={"chip" + (ratio === r.id ? " on" : "")} onClick={() => { setRatio(r.id); p.onCropRatio(r.ratio); }}>{r.label}</button>)}
        <button className="btn small" onClick={p.onApplyCrop}><Icon name="check" /> Apply crop</button>
        <button className="btn small ghost" onClick={p.onCancelCrop}>Cancel</button>
        <span className="muted small">Drag the gold box. Enter applies, Esc cancels.</span>
      </div>,
    );
  }
  if (tool === "rotate") {
    const pl = p.photo?.pipeline;
    parts.push(pl ? (
      <div key="rot" className="opt-group" role="group" aria-label="Rotate">
        <button className="btn small ghost" title="Rotate left" onClick={() => p.onPipeline({ rotate: (pl.rotate + 3) % 4 }, "Rotate left")}><Icon name="rotL" /> Left</button>
        <button className="btn small ghost" title="Rotate right" onClick={() => p.onPipeline({ rotate: (pl.rotate + 1) % 4 }, "Rotate right")}><Icon name="rotR" /> Right</button>
        <button className="btn small ghost" title="Flip left to right" onClick={() => p.onPipeline({ flipH: !pl.flipH }, "Flip")}><Icon name="flipH" /> Flip</button>
        <button className="btn small ghost" title="Flip upside down" onClick={() => p.onPipeline({ flipV: !pl.flipV }, "Flip vertical")}><Icon name="flipV" /> Flip vertical</button>
        <label className="opt wide"><span>Straighten {pl.straighten.toFixed(1)}°</span>
          <input type="range" aria-label="Straighten" min={-45} max={45} step={0.5} value={pl.straighten}
            onChange={(e) => p.onPipeline({ straighten: Number(e.target.value) }, "Straighten", true)} onDoubleClick={() => p.onPipeline({ straighten: 0 }, "Straighten")} /></label>
        <span className="muted small">Working on: {p.photo?.name}</span>
      </div>
    ) : <span key="rot" className="muted small">Add a photo first. Rotate works on the selected photo.</span>);
  }
  if (tool === "resize") {
    const ar = p.doc.width / p.doc.height;
    parts.push(
      <div key="size" className="opt-group" role="group" aria-label="Canvas size">
        <label className="opt"><span>Width</span><input type="number" aria-label="Canvas width" value={w} onChange={(e) => { setW(e.target.value); if (lock) setH(String(Math.round(Number(e.target.value) / ar) || "")); }} /></label>
        <button className={"chip icon-only" + (lock ? " on" : "")} aria-pressed={lock} title="Keep the shape" aria-label="Keep the shape" onClick={() => setLock(!lock)}><Icon name={lock ? "lock" : "unlock"} /></button>
        <label className="opt"><span>Height</span><input type="number" aria-label="Canvas height" value={h} onChange={(e) => { setH(e.target.value); if (lock) setW(String(Math.round(Number(e.target.value) * ar) || "")); }} /></label>
        <label className="opt check"><input type="checkbox" checked={scale} onChange={(e) => setScale(e.target.checked)} /> Scale contents</label>
        <button className="btn small" onClick={() => { const [a, b] = clampSize(w, h); p.onResize(a, b, scale); }}>Apply size</button>
        <span className="opt-sep" />
        <button className="btn small ghost" disabled={!p.photo} onClick={() => p.onPlace("cover")}>Fill with photo</button>
        <button className="btn small ghost" disabled={!p.photo} onClick={() => p.onPlace("contain")}>Fit whole photo</button>
        <button className="btn small ghost" disabled={!p.photo} onClick={p.onFitToPhoto}>Canvas = photo size</button>
        <span className="opt-sep" />
        <label className="opt check"><input type="checkbox" checked={p.doc.background === "transparent"} onChange={(e) => p.onBackground(e.target.checked ? "transparent" : "#ffffff")} /> See-through background</label>
        {p.doc.background !== "transparent" ? <Color label="Background" value={p.doc.background} onChange={p.onBackground} /> : null}
      </div>,
    );
  }
  if (show("text")) {
    parts.push(
      <div key="text" className="opt-group" role="group" aria-label="Text style">
        <label className="opt"><span>Font</span><select aria-label="Text font" value={s.fontFamily} onChange={(e) => onStyle({ fontFamily: e.target.value })}>{TEXT_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <Num label="Size" value={s.fontSize} min={8} max={800} onChange={(v) => onStyle({ fontSize: v })} />
        <label className="opt"><span>Weight</span><select aria-label="Text weight" value={s.fontWeight} onChange={(e) => onStyle({ fontWeight: Number(e.target.value) })}><option value={400}>Regular</option><option value={700}>Bold</option><option value={900}>Heavy</option></select></label>
        <Color label="Colour" value={s.color} onChange={(v) => onStyle({ color: v })} />
        <label className="opt check"><input type="checkbox" checked={s.outline !== null} onChange={(e) => onStyle({ outline: e.target.checked ? "#000000" : null })} /> Outline</label>
        {s.outline !== null ? <><Color label="Outline colour" value={s.outline} onChange={(v) => onStyle({ outline: v })} /><Num label="Outline width" value={s.outlineWidth} min={1} max={40} onChange={(v) => onStyle({ outlineWidth: v })} /></> : null}
        <label className="opt check"><input type="checkbox" checked={s.shadow} onChange={(e) => onStyle({ shadow: e.target.checked })} /> Shadow</label>
      </div>,
    );
  }
  if (["rect", "ellipse", "line", "arrow", "step"].some(show)) {
    const filled = show("rect") || show("ellipse");
    parts.push(
      <div key="shape" className="opt-group" role="group" aria-label="Shape style">
        <Color label="Colour" value={s.color} onChange={(v) => onStyle({ color: v })} />
        {!show("step") || show("rect") || show("line") ? <Num label="Line width" value={s.strokeWidth} min={1} max={80} onChange={(v) => onStyle({ strokeWidth: v })} /> : null}
        {filled ? <label className="opt check"><input type="checkbox" checked={s.fill !== null} onChange={(e) => onStyle({ fill: e.target.checked ? "#FFFFFF" : null })} /> Fill</label> : null}
        {filled && s.fill !== null ? <Color label="Fill colour" value={s.fill} onChange={(v) => onStyle({ fill: v })} /> : null}
      </div>,
    );
  }
  if (show("blur") || show("pixelate")) {
    parts.push(
      <div key="fx" className="opt-group" role="group" aria-label="Effect strength">
        <label className="opt wide"><span>Strength {s.effectStrength}</span><input type="range" aria-label="Effect strength" min={2} max={80} value={s.effectStrength} onChange={(e) => onStyle({ effectStrength: Number(e.target.value) })} /></label>
        <span className="muted small"><Icon name="warn" /> Blur and pixelate can sometimes be partly undone. For passwords, faces or addresses, use Redact.</span>
      </div>,
    );
  }
  if (show("redact")) {
    parts.push(
      <div key="redact" className="opt-group" role="group" aria-label="Redact">
        <Color label="Cover colour" value={s.redactColor} onChange={(v) => onStyle({ redactColor: v })} />
        <span className="muted small"><Icon name="shield" /> Burned in when you export: the hidden pixels are replaced, not covered.</span>
      </div>,
    );
  }
  if (!parts.length) {
    const hint = tool === "select" ? "Click a layer to change it. Drag empty space to select several. Space + drag to pan." : "Click or drag on the canvas.";
    parts.push(<span key="hint" className="muted small">{hint}</span>);
  }
  return <div className="tool-options glass">{parts}</div>;
}
