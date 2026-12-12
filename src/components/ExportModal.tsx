import { useEffect, useRef, useState } from "react";
import type { Api } from "../lib/api";
import { FORMATS, fileNameFor, formatBytes, formatInfo, removedReport, withExtension } from "../lib/format";
import type { Bitmap, ExportOptions, ExportResult, Format, MetaSummary, Region, Settings } from "../lib/types";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export interface ExportModalProps {
  api: Api;
  settings: Settings;
  title: string;
  background: string;
  metas: MetaSummary[];
  /** Full-size picture. exact = re-render photos at their final size first (slower, sharper). */
  frame(exact: boolean): Promise<Bitmap>;
  regions(): Region[];
  onDone(message: string): void;
  onError(e: unknown): void;
  onClose(): void;
}

/** Save or copy the finished picture. Metadata never comes along: files are built from pixels only. */
export function ExportModal(p: ExportModalProps) {
  const { api } = p;
  const [format, setFormat] = useState<Format>(p.settings.exportFormat);
  const [quality, setQuality] = useState(p.settings.exportQuality);
  const [useTarget, setUseTarget] = useState(false);
  const [targetKb, setTargetKb] = useState(500);
  const [preview, setPreview] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<ExportResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fast = useRef<Bitmap | null>(null);
  const info = formatInfo(format);
  const canTarget = info.lossy;

  const options = (): ExportOptions => ({
    format, quality, avifSpeed: p.settings.avifSpeed,
    background: p.background === "transparent" ? "#ffffff" : p.background,
    targetKb: useTarget && canTarget ? Math.max(1, Math.round(targetKb)) : null,
  });

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const f = await p.frame(false);
        if (!alive) return;
        fast.current = f;
        const r = await api.previewExport(f, p.regions(), 640);
        if (alive) setPreview(r.preview);
      } catch (e) { if (alive) p.onError(e); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    setEstimate(null);
    const t = setTimeout(async () => {
      for (let i = 0; i < 50 && !fast.current; i++) await new Promise((r) => setTimeout(r, 100));
      if (!alive || !fast.current) return;
      try {
        const r = await api.estimateExport(fast.current, p.regions(), options());
        if (alive) setEstimate(r);
      } catch (e) { if (alive) setEstimate({ size: 0, quality: 0, fits: false, message: String(e), path: null, preview: null }); }
    }, 350);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [format, quality, useTarget, targetKb]);

  const removed = removedReport(p.metas);

  async function exportFile() {
    const chosen = await api.pickSave(fileNameFor(p.title, format), "export", info.ext);
    if (!chosen) return;
    setBusy("Saving…");
    try {
      const path = withExtension(chosen, format);
      const f = await p.frame(true);
      const r = await api.exportImage(f, p.regions(), options(), path);
      const name = path.split(/[\\/]/).pop();
      const extra = r.message ? " " + r.message : "";
      p.onDone("Saved " + name + " (" + formatBytes(r.size) + ")." + extra + (removed ? " Left behind: " + removed + "." : ""));
      p.onClose();
    } catch (e) { p.onError(e); } finally { setBusy(null); }
  }

  async function copy() {
    setBusy("Copying…");
    try {
      const f = await p.frame(true);
      const r = await api.copyImage(f, p.regions());
      p.onDone(r.message || "Copied to the clipboard.");
      p.onClose();
    } catch (e) { p.onError(e); } finally { setBusy(null); }
  }

  return (
    <Modal title="Export" onClose={p.onClose} wide className="export-modal">
      <div className="export-grid">
        <div className="export-preview">
          {preview ? <img src={preview} alt="Preview of the exported picture" /> : <span className="muted small">Making preview…</span>}
          <p className="hint">This is exactly what gets saved: blur, pixelate and redact boxes are burned in.</p>
        </div>
        <div className="form-col">
          <div className="seg" role="radiogroup" aria-label="Format">
            {FORMATS.map((f) => (
              <button key={f.id} role="radio" aria-checked={format === f.id} className={format === f.id ? "on" : ""} onClick={() => setFormat(f.id)}>{f.label}</button>
            ))}
          </div>
          <p className="hint">{info.note}</p>
          {info.lossy ? (
            <label className="slider">
              <span className="slider-head"><span>Quality</span><span className="num">{quality}</span></span>
              <input type="range" aria-label="Quality" min={1} max={100} value={quality} disabled={useTarget} onChange={(e) => setQuality(Number(e.target.value))} />
            </label>
          ) : null}
          <label className="check"><input type="checkbox" checked={useTarget && canTarget} disabled={!canTarget} onChange={(e) => setUseTarget(e.target.checked)} />Aim for a file size</label>
          {useTarget && canTarget ? (
            <label className="inline">Target KB <input type="number" aria-label="Target KB" min={1} max={100000} value={targetKb} onChange={(e) => setTargetKb(Number(e.target.value))} /></label>
          ) : null}
          {!canTarget ? <p className="hint">PNG is lossless, so its size can't be aimed. Pick JPG, WebP or AVIF for a size limit.</p> : null}
          <label className="check locked" title="Always on">
            <input type="checkbox" checked disabled readOnly aria-label="Strip EXIF and GPS metadata" />Strip EXIF &amp; GPS metadata
          </label>
          <p className="hint"><Icon name="shield" /> Always on. TekPix builds the file from pixels only, so location, camera and date details never come along.{removed ? " Left behind from your photos: " + removed + "." : ""}</p>
          <div className="estimate" aria-live="polite">
            {estimate ? (
              <>
                <b>About {formatBytes(estimate.size)}</b>
                {info.lossy ? <span className="muted"> at quality {estimate.quality}</span> : null}
                {estimate.message ? <p className={"small" + (estimate.fits ? "" : " warn-text")}>{estimate.message}</p> : null}
              </>
            ) : <span className="muted">Working out the size…</span>}
          </div>
          <div className="row-btns">
            <button className="btn" disabled={!!busy} onClick={() => void exportFile()}><Icon name="export" />Export to File</button>
            <button className="btn ghost" disabled={!!busy} onClick={() => void copy()}><Icon name="copy" />Copy to Clipboard</button>
            {busy ? <span className="muted small">{busy}</span> : null}
          </div>
          {format === "jpg" && p.background === "transparent" ? <p className="hint">JPG has no see-through areas; they become white.</p> : null}
        </div>
      </div>
    </Modal>
  );
}
