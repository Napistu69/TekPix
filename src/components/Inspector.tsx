import type { LayerInfo } from "../lib/editor";
import { LOOKS, SLIDERS, isDefaultPipeline } from "../lib/pipeline";
import type { Adjustments, LookPreview, Pipeline } from "../lib/types";
import { Icon } from "./Icon";

export type InspectorTab = "adjust" | "filters" | "layers" | "history";
const TABS: { id: InspectorTab; label: string; icon: string }[] = [
  { id: "adjust", label: "Adjust", icon: "sliders" },
  { id: "filters", label: "Filters", icon: "sparkle" },
  { id: "layers", label: "Layers", icon: "layers" },
  { id: "history", label: "History", icon: "history" },
];

export interface InspectorProps {
  tab: InspectorTab;
  onTab(t: InspectorTab): void;
  photo: { id: string; name: string; pipeline: Pipeline } | null;
  onPipeline(p: Partial<Pipeline>, label: string, live?: boolean): void;
  looks: LookPreview[];
  layers: LayerInfo[];
  onLayer(action: "select" | "up" | "down" | "visible" | "lock" | "delete", id: string): void;
  history: { labels: string[]; index: number };
  onJump(i: number): void;
}

function NoPhoto() {
  return <p className="muted small pad">Add a photo to use this. Open, paste or drop a picture.</p>;
}

export function Inspector(p: InspectorProps) {
  const pl = p.photo?.pipeline;
  return (
    <aside className="inspector glass" aria-label="Inspector">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={p.tab === t.id} className={"tab" + (p.tab === t.id ? " on" : "")} onClick={() => p.onTab(t.id)}>
            <Icon name={t.icon} /> {t.label}
          </button>
        ))}
      </div>
      <div className="tab-body" role="tabpanel">
        {p.tab === "adjust" ? (pl ? (
          <div className="sliders">
            <p className="muted small">Photo: <b>{p.photo?.name}</b></p>
            {SLIDERS.map((s) => (
              <label key={s.key} className="slider">
                <span className="slider-head"><span>{s.label}</span><span className="num">{pl.adjust[s.key]}</span></span>
                <input type="range" aria-label={s.label} min={s.min} max={s.max} value={pl.adjust[s.key]}
                  onChange={(e) => p.onPipeline({ adjust: { ...pl.adjust, [s.key]: Number(e.target.value) } as Adjustments }, s.label, true)}
                  onDoubleClick={() => p.onPipeline({ adjust: { ...pl.adjust, [s.key]: 0 } }, "Reset " + s.label.toLowerCase())} />
              </label>
            ))}
            <button className="btn small ghost" disabled={isDefaultPipeline({ ...pl, rotate: 0, flipH: false, flipV: false, straighten: 0, crop: null, look: null })}
              onClick={() => p.onPipeline({ adjust: { brightness: 0, contrast: 0, saturation: 0, temperature: 0, sharpen: 0, vignette: 0 } }, "Reset adjustments")}>Reset all</button>
            <p className="muted small">Tip: double-click a slider to reset it.</p>
          </div>
        ) : <NoPhoto />) : null}

        {p.tab === "filters" ? (pl ? (
          <div className="looks">
            <div className="look-grid">
              <button className={"look" + (pl.look === null ? " on" : "")} onClick={() => p.onPipeline({ look: null }, "No look")}>
                <span className="look-img none">Original</span><span className="look-name">None</span>
              </button>
              {LOOKS.map((l) => {
                const prev = p.looks.find((x) => x.id === l.id);
                return (
                  <button key={l.id} className={"look" + (pl.look === l.id ? " on" : "")} title={prev?.blurb ?? l.name} onClick={() => p.onPipeline({ look: l.id }, "Look: " + l.name)}>
                    {prev ? <img className="look-img" src={prev.png} alt="" /> : <span className="look-img loading" />}
                    <span className="look-name">{l.name}</span>
                  </button>
                );
              })}
            </div>
            {pl.look ? (
              <label className="slider">
                <span className="slider-head"><span>Strength</span><span className="num">{pl.lookStrength}%</span></span>
                <input type="range" aria-label="Look strength" min={0} max={100} value={pl.lookStrength} onChange={(e) => p.onPipeline({ lookStrength: Number(e.target.value) }, "Look strength", true)} />
              </label>
            ) : null}
          </div>
        ) : <NoPhoto />) : null}

        {p.tab === "layers" ? (
          p.layers.length ? (
            <ul className="layers" aria-label="Layers, top first">
              {[...p.layers].reverse().map((l) => (
                <li key={l.id} className={"layer" + (l.selected ? " on" : "") + (l.visible ? "" : " hidden")}>
                  <button className="layer-name" onClick={() => p.onLayer("select", l.id)} title={l.name}><Icon name={l.kind === "photo" ? "image" : l.kind === "text" ? "text" : l.kind} /><span className="ellipsis">{l.name}</span></button>
                  <button className="icon-btn tiny ghost" aria-label={l.visible ? "Hide" : "Show"} title={l.visible ? "Hide" : "Show"} onClick={() => p.onLayer("visible", l.id)}><Icon name={l.visible ? "eye" : "eyeOff"} /></button>
                  <button className="icon-btn tiny ghost" aria-label={l.locked ? "Unlock" : "Lock"} title={l.locked ? "Unlock" : "Lock"} onClick={() => p.onLayer("lock", l.id)}><Icon name={l.locked ? "lock" : "unlock"} /></button>
                  <button className="icon-btn tiny ghost" aria-label="Bring forward" title="Bring forward" onClick={() => p.onLayer("up", l.id)}><Icon name="up" /></button>
                  <button className="icon-btn tiny ghost" aria-label="Send backward" title="Send backward" onClick={() => p.onLayer("down", l.id)}><Icon name="down" /></button>
                  <button className="icon-btn tiny ghost" aria-label="Delete layer" title="Delete layer" onClick={() => p.onLayer("delete", l.id)}><Icon name="trash" /></button>
                </li>
              ))}
            </ul>
          ) : <p className="muted small pad">Nothing here yet. Add a photo, text or shapes.</p>
        ) : null}

        {p.tab === "history" ? (
          <ol className="history" aria-label="History">
            {p.history.labels.map((l, i) => (
              <li key={i}><button className={"hist" + (i === p.history.index ? " on" : "") + (i > p.history.index ? " undone" : "")} onClick={() => p.onJump(i)}>{l}</button></li>
            ))}
          </ol>
        ) : null}
      </div>
    </aside>
  );
}
