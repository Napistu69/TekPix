import { Icon } from "./Icon";

export function StatusBar({ preset, width, height, zoom, estimate, onZoom, onFit }: {
  preset: string; width: number; height: number; zoom: number; estimate: string; onZoom(dir: 1 | -1): void; onFit(): void;
}) {
  return (
    <footer className="statusbar glass">
      <span className="sb-item" title="Canvas size">{preset} · {width} × {height}</span>
      <span className="sb-item zoom">
        <button className="icon-btn tiny ghost" aria-label="Zoom out" title="Zoom out (Ctrl -)" onClick={() => onZoom(-1)}><Icon name="minus" /></button>
        <span className="num" aria-label="Zoom">{Math.round(zoom * 100)}%</span>
        <button className="icon-btn tiny ghost" aria-label="Zoom in" title="Zoom in (Ctrl +)" onClick={() => onZoom(1)}><Icon name="plus" /></button>
        <button className="icon-btn tiny ghost" aria-label="Fit to window" title="Fit to window (Ctrl 0)" onClick={onFit}><Icon name="fit" /></button>
      </span>
      <span className="sb-item" title="Estimated size with your default export settings">{estimate}</span>
      <span className="sb-fill" />
      <span className="sb-item privacy"><Icon name="shield" /> Offline. Nothing leaves this computer.</span>
    </footer>
  );
}
