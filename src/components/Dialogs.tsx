import { useEffect, useState } from "react";
import type { Api } from "../lib/api";
import { LINKS, VERSION } from "../lib/api";
import { FORMATS } from "../lib/format";
import { FONT_FAMILIES, MAX_FONT, MIN_FONT, THEMES, normalizeSettings, resolveTheme } from "../lib/theme";
import type { AppInfo, Format, Settings } from "../lib/types";
import { SHORTCUTS } from "../lib/shortcuts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export function Brand({ size = "md" }: { size?: "md" | "lg" }) {
  return <span className={"brand brand-" + size}><span className="tek">Tek</span><span className="pix">Pix</span></span>;
}

/** Only these addresses can be opened, and only after the user says yes. */
export const ALLOWED_LINKS = [LINKS.github, LINKS.releases, LINKS.overseer];

export function LinkConfirm({ url, onOpen, onClose }: { url: string; onOpen(url: string): void; onClose(): void }) {
  const ok = ALLOWED_LINKS.includes(url);
  return (
    <Modal title="Open this link?" onClose={onClose}>
      <div className="form-col">
        <p className="hint">This opens a page in your web browser. TekPix itself never goes online.</p>
        <code className="url-box" data-testid="confirm-url">{url}</code>
        <div className="row-btns">
          {ok ? <button className="btn" autoFocus onClick={() => { onOpen(url); onClose(); }}><Icon name="open" />Open in browser</button> : null}
          <button className="btn ghost" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

export function SettingsDialog({ settings, onChange, onClearData, onClose }: { settings: Settings; onChange(s: Settings): void; onClearData(): void; onClose(): void }) {
  const set = (p: Partial<Settings>) => onChange(normalizeSettings({ ...settings, ...p }));
  const v = resolveTheme(settings);
  const noCustom = { text: null, accent: null, background: null, button: null };
  const colour = (k: keyof Settings["custom"], label: string, fallback: string) => (
    <label className="pick">{label}
      <input type="color" aria-label={label + " colour"} value={settings.custom[k] ?? fallback} onChange={(e) => set({ theme: "custom", custom: { ...settings.custom, [k]: e.target.value } })} />
    </label>
  );
  return (
    <Modal title="Settings" onClose={onClose} wide>
      <div className="form-col">
        <div className="set-group">
          <h3>Theme</h3>
          <div className="theme-cards">
            {Object.entries(THEMES).map(([k, t]) => (
              <button key={k} className={"theme-card" + (settings.theme === k ? " on" : "")} aria-pressed={settings.theme === k}
                style={{ background: "linear-gradient(135deg, " + t.vars.bg1 + ", " + t.vars.bg3 + ")", color: t.vars.text }}
                onClick={() => set({ theme: k as Settings["theme"], custom: noCustom })}>
                <span className="tc-chip" style={{ background: t.vars.button, color: t.vars.buttonText }}>Aa</span>{t.label}
              </button>
            ))}
          </div>
          <h3>Custom colours</h3>
          <div className="color-row">
            {colour("text", "Text", v.text)}{colour("accent", "Accent", v.accent)}{colour("background", "Background", v.bg2)}{colour("button", "Buttons", v.button)}
          </div>
          <div className="row-btns"><button className="btn ghost small" onClick={() => set({ theme: "ember", custom: noCustom })}>Reset colours</button></div>
        </div>
        <div className="set-group">
          <h3>Text</h3>
          <div className="form-row">
            <label>Font<select aria-label="App font" value={settings.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })}>{FONT_FAMILIES.map((f) => <option key={f}>{f}</option>)}</select></label>
            <label>Size<input type="number" aria-label="Text size" min={MIN_FONT} max={MAX_FONT} value={settings.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })} /></label>
          </div>
        </div>
        <div className="set-group">
          <h3>Export defaults</h3>
          <div className="form-row">
            <label>Format<select aria-label="Default format" value={settings.exportFormat} onChange={(e) => set({ exportFormat: e.target.value as Format })}>{FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
            <label>Quality<input type="number" aria-label="Default quality" min={1} max={100} value={settings.exportQuality} onChange={(e) => set({ exportQuality: Number(e.target.value) })} /></label>
            <label>AVIF speed<select aria-label="AVIF speed" value={settings.avifSpeed} onChange={(e) => set({ avifSpeed: Number(e.target.value) })}>
              <option value={3}>Slow, smallest</option><option value={6}>Balanced</option><option value={9}>Fast</option></select></label>
          </div>
          <p className="hint">Location, camera and date details are always removed from exports.</p>
        </div>
        <div className="set-group">
          <h3>Privacy</h3>
          <label className="check"><input type="checkbox" checked={settings.rememberRecent} onChange={(e) => set({ rememberRecent: e.target.checked, recent: e.target.checked ? settings.recent : [] })} />Remember recently opened files</label>
          <label className="check"><input type="checkbox" checked={settings.updateCheck} onChange={(e) => set({ updateCheck: e.target.checked })} />Remind me to check for updates (off by default)</label>
          <p className="hint">TekPix never goes online by itself. With the reminder on, About offers to open the releases page in your browser, after you confirm.</p>
          <div className="row-btns"><button className="btn ghost danger" onClick={onClearData}><Icon name="trash" />Clear all local data…</button></div>
          <p className="hint">Removes your settings and recent files list from this computer. Your pictures are not touched.</p>
        </div>
        <div className="set-group">
          <h3>Keyboard</h3>
          <dl className="keys">{SHORTCUTS.map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl>
        </div>
      </div>
    </Modal>
  );
}

export function AboutDialog({ api, updateCheck, onLink, onClose }: { api: Api; updateCheck: boolean; onLink(url: string): void; onClose(): void }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => { api.appInfo().then(setInfo).catch(() => undefined); }, [api]);
  return (
    <Modal title="About" onClose={onClose}>
      <div className="about">
        <img src="/icon.png" alt="" className="about-icon" />
        <Brand size="lg" />
        <p className="muted">Version {info?.version ?? VERSION}</p>
        <p>A quick, private photo and thumbnail editor. Crop, adjust, add text and arrows, hide secrets, and export small clean files with no hidden location data. Everything stays on this computer.</p>
        <p className="small">Free and open source under the MIT License. © 2026 Napištu / TekTribe Ecosystem.</p>
        <div className="row-btns center">
          <button className="btn" onClick={() => onLink(LINKS.github)}><Icon name="open" />GitHub</button>
          <button className="btn ghost" onClick={() => onLink(LINKS.overseer)}><Icon name="open" />overseer.ae</button>
          {updateCheck ? <button className="btn ghost" onClick={() => onLink(LINKS.releases)}><Icon name="open" />Check for updates</button> : null}
        </div>
        <p className="hint">Links open in your browser only after you confirm.{updateCheck ? "" : " Update reminders are off (turn them on in Settings)."}</p>
      </div>
    </Modal>
  );
}
