import { useState } from "react";
import { PRESETS, clampSize, type Preset } from "../lib/presets";
import { Icon } from "./Icon";

/** First screen: pick a size, or bring a picture in. */
export function Welcome({ recent, onPreset, onCustom, onOpen, onPaste, onOpenProject, onRecent }: {
  recent: string[]; onPreset(p: Preset): void; onCustom(w: number, h: number): void; onOpen(): void; onPaste(): void; onOpenProject(): void; onRecent(path: string): void;
}) {
  const [w, setW] = useState("1600");
  const [h, setH] = useState("900");
  return (
    <div className="welcome">
      <div className="welcome-card glass">
        <h1 className="brand brand-lg"><span className="tek">Tek</span><span className="pix">Pix</span></h1>
        <p className="muted">Thumbnail in a minute. Pick a size, or bring in a picture.</p>
        <div className="presets">
          {PRESETS.map((p) => {
            const k = 64 / Math.max(p.width, p.height);
            return (
              <button key={p.id} className="preset" onClick={() => onPreset(p)} aria-label={p.label + " " + p.width + " by " + p.height}>
                <span className="preset-shape" style={{ width: p.width * k, height: p.height * k }} />
                <span className="preset-name">{p.label}</span>
                <span className="muted small">{p.width} × {p.height} · {p.hint}</span>
              </button>
            );
          })}
          <div className="preset custom">
            <span className="preset-name">Custom size</span>
            <span className="custom-row">
              <input type="number" aria-label="Width" value={w} min={16} max={8192} onChange={(e) => setW(e.target.value)} />
              <span className="muted">×</span>
              <input type="number" aria-label="Height" value={h} min={16} max={8192} onChange={(e) => setH(e.target.value)} />
            </span>
            <button className="btn small" onClick={() => onCustom(...clampSize(w, h))}>Create</button>
          </div>
        </div>
        <div className="row-btns center">
          <button className="btn" onClick={onOpen}><Icon name="image" /> Open image</button>
          <button className="btn ghost" onClick={onPaste}><Icon name="paste" /> Paste from clipboard</button>
          <button className="btn ghost" onClick={onOpenProject}><Icon name="project" /> Open .tekpix</button>
        </div>
        <p className="hint">Or drop a picture anywhere on this window. PNG, JPG, WebP, BMP and GIF.</p>
        {recent.length ? (
          <div className="recent">
            <h3>Recent</h3>
            <ul>
              {recent.slice(0, 6).map((r) => (
                <li key={r}><button className="recent-item" onClick={() => onRecent(r)} title={r}><Icon name={r.toLowerCase().endsWith(".tekpix") ? "project" : "image"} /><span className="ellipsis">{r.split(/[\\/]/).pop()}</span><span className="ellipsis muted small">{r}</span></button></li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="privacy"><Icon name="shield" /> Offline. Nothing leaves this computer.</p>
      </div>
    </div>
  );
}
