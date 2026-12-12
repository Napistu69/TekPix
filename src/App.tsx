import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandPalette } from "./components/CommandPalette";
import { AboutDialog, LinkConfirm, SettingsDialog } from "./components/Dialogs";
import { ExportModal } from "./components/ExportModal";
import { Icon } from "./components/Icon";
import { Inspector, type InspectorTab } from "./components/Inspector";
import { Banner } from "./components/Modal";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { Toasts, type Toast } from "./components/Toasts";
import { ToolOptions } from "./components/ToolOptions";
import { ToolRail } from "./components/ToolRail";
import { Welcome } from "./components/Welcome";
import { getApi, IMAGE_EXTS, LINKS, VERSION, type Api } from "./lib/api";
import { DEFAULT_STYLE, Editor, PREVIEW_MAX, type Snapshot, type Tool, type ToolStyle } from "./lib/editor";
import { formatBytes, formatInfo } from "./lib/format";
import { History } from "./lib/history";
import type { Command } from "./lib/palette";
import { defaultPipeline, normalizePipeline } from "./lib/pipeline";
import { presetLabel, type Preset } from "./lib/presets";
import { isTypingTarget, toolForKey } from "./lib/shortcuts";
import { applyTheme, DEFAULT_SETTINGS } from "./lib/theme";
import type { LookPreview, MetaSummary, OpenedImage, Pipeline, Project, Settings } from "./lib/types";

interface DocState { preset: string; title: string; path: string | null }
type ModalName = "settings" | "about" | "export" | "palette" | null;

const MAX_DOC = 8192;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const extOf = (p: string) => (p.split(/[\\/]/).pop() ?? "").split(".").pop()?.toLowerCase() ?? "";
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const emptySnapshot = (width: number, height: number, background = "#ffffff"): Snapshot => ({ doc: { width, height, background }, objects: [], photos: {} });

/** Describe what a photo carried, for the "won't be in your export" note. */
function carried(m: MetaSummary): string {
  const bits: string[] = [];
  if (m.gps) bits.push("its GPS location");
  if (m.camera) bits.push("the camera (" + m.camera + ")");
  if (m.taken) bits.push("the date taken");
  if (!bits.length && m.exifFields > 0) bits.push(m.exifFields + " hidden details");
  return bits.join(", ");
}

export default function App({ api: given }: { api?: Api } = {}) {
  const [api, setApi] = useState<Api | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [doc, setDocState] = useState<DocState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tool, setToolState] = useState<Tool>("select");
  const [style, setStyle] = useState<ToolStyle>(DEFAULT_STYLE);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<InspectorTab>("adjust");
  const [looks, setLooks] = useState<LookPreview[]>([]);
  const [modal, setModal] = useState<ModalName>(null);
  const [link, setLink] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [estimate, setEstimate] = useState("");
  const [zoom, setZoom] = useState(1);
  const [updateBanner, setUpdateBanner] = useState(false);

  const editorRef = useRef<Editor | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const history = useRef(new History<Snapshot>());
  const metas = useRef(new Map<string, MetaSummary>());
  const docRef = useRef<DocState | null>(null);
  const dirtyRef = useRef(false);
  const lastCommit = useRef({ label: "", t: 0 });
  const toastId = useRef(0);

  const setDoc = (d: DocState | null) => { docRef.current = d; setDocState(d); };
  const markDirty = (v: boolean) => { dirtyRef.current = v; setDirty(v); };
  const bump = () => setTick((t) => t + 1);
  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = ++toastId.current;
    setToasts((l) => [...l.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((l) => l.filter((t) => t.id !== id)), tone === "error" ? 9000 : 5000);
  }, []);
  const fail = useCallback((e: unknown) => toast(errText(e), "error"), [toast]);

  // ---------- start-up ----------
  useEffect(() => {
    let alive = true;
    void (given ? Promise.resolve(given) : getApi()).then(async (a) => {
      if (!alive) return;
      setApi(a);
      try {
        const s = await a.getSettings();
        if (!alive) return;
        setSettings(s);
        if (s.updateCheck) setUpdateBanner(true);
      } catch (e) { fail(e); }
    });
    return () => { alive = false; };
  }, [fail, given]);

  useEffect(() => { applyTheme(settings); }, [settings]);

  const updateSettings = useCallback((s: Settings) => {
    setSettings(s);
    api?.setSettings(s).then(setSettings).catch(fail);
  }, [api, fail]);

  // ---------- the editor ----------
  const commit = useCallback((label: string, live = false) => {
    const ed = editorRef.current;
    if (!ed) return;
    const now = Date.now();
    const snap = ed.snapshot();
    if (live && lastCommit.current.label === label && now - lastCommit.current.t < 1500) history.current.amend(snap);
    else history.current.push(label, snap);
    lastCommit.current = { label, t: now };
    markDirty(true);
    bump();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!api || !host) return;
    const el = document.createElement("canvas");
    host.appendChild(el);
    // The editor can fire events from inside its constructor (it fits the view straight away),
    // so the callbacks must not touch the "ed" binding until it exists.
    let made: Editor | null = null;
    const ed = new Editor(el, host, api, {
      change: (label) => { if (made) commit(label); },
      select: () => { if (made) setStyle({ ...made.style }); bump(); },
      view: () => { if (made) setZoom(made.zoom); },
      toolDone: () => { made?.setTool("select"); setToolState("select"); bump(); },
      error: (m) => toast(m, "error"),
    });
    made = ed;
    setZoom(ed.zoom);
    editorRef.current = ed;
    history.current.reset("Start", ed.snapshot());
    return () => {
      ed.dispose();
      editorRef.current = null;
      host.replaceChildren();
    };
  }, [api, commit, toast]);

  const ed = editorRef.current;

  // ---------- documents ----------
  async function confirmDiscard(): Promise<boolean> {
    if (!dirtyRef.current || !api) return true;
    return api.ask("You have unsaved changes. Throw them away?", "TekPix", "Discard", "Keep editing");
  }

  async function startDoc(d: DocState, snap: Snapshot, label: string) {
    const e = editorRef.current;
    if (!e) return;
    e.setTool("select");
    setToolState("select");
    await e.restore(snap);
    e.autoFit = true;
    e.fit();
    history.current.reset(label, e.snapshot());
    setDoc(d);
    markDirty(false);
    bump();
    void api?.releaseSources(e.sources()).catch(() => undefined);
  }

  async function newCanvas(preset: string, w: number, h: number) {
    if (!(await confirmDiscard())) return;
    await startDoc({ preset, title: presetLabel(preset), path: null }, emptySnapshot(w, h), "New " + w + " x " + h);
  }

  async function placeImage(o: OpenedImage) {
    const e = editorRef.current;
    if (!api || !e) return;
    metas.current.set(o.id, o.meta);
    const bmp = await api.renderImage(o.id, defaultPipeline(), null, null, PREVIEW_MAX);
    if (!docRef.current) {
      const k = Math.min(1, MAX_DOC / Math.max(o.width, o.height));
      const w = Math.max(16, Math.round(o.width * k)), h = Math.max(16, Math.round(o.height * k));
      await e.restore(emptySnapshot(w, h));
      e.addPhoto(o, bmp, "cover", true);
      await startDoc({ preset: "photo", title: o.name, path: null }, e.snapshot(), "Open " + o.name);
    } else {
      const first = e.photos.size === 0;
      e.addPhoto(o, bmp, first ? "cover" : "contain", first);
      commit("Add " + o.name);
    }
    const c = carried(o.meta);
    if (c) toast("This photo carries " + c + ". None of that goes into your export.");
  }

  async function openProjectPath(path: string) {
    if (!api || !(await confirmDiscard())) return;
    const lp = await api.openProject(path);
    const pr = lp.project;
    const byId = new Map(lp.images.map((i) => [i.id, i]));
    const photos: Snapshot["photos"] = {};
    for (const img of pr.images) {
      const o = byId.get(img.source);
      if (o) photos[img.id] = { source: img.source, pipeline: normalizePipeline(img.pipeline), width: o.width, height: o.height, name: o.name };
    }
    const objects = ((pr.layers as { objects?: Record<string, unknown>[] } | null)?.objects ?? []).filter((x) => x && typeof x === "object");
    await startDoc({ preset: pr.preset || "custom", title: pr.title || baseName(lp.path).replace(/\.tekpix$/i, ""), path: lp.path }, { doc: { ...pr.canvas }, objects, photos }, "Open project");
    setSettings(await api.getSettings());
  }

  async function openPath(path: string) {
    if (!api) return;
    try {
      const ext = extOf(path);
      if (ext === "tekpix") return await openProjectPath(path);
      if (!IMAGE_EXTS.includes(ext)) { toast("TekPix opens PNG, JPG, WebP, BMP, GIF and .tekpix files.", "warn"); return; }
      await placeImage(await api.openImage(path));
      setSettings(await api.getSettings());
    } catch (e) { fail(e); }
  }

  async function openDialog(kind: "image" | "project" | "any" = "any") {
    if (!api) return;
    const p = await api.pickOpen(kind);
    if (p) await openPath(p);
  }

  async function openBytes(name: string, bytes: Uint8Array) {
    if (!api) return;
    try { await placeImage(await api.openImageBytes(name, bytes)); } catch (e) { fail(e); }
  }

  async function pasteButton() {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith("image/"));
        if (type) { const blob = await it.getType(type); return void (await openBytes("Pasted picture.png", new Uint8Array(await blob.arrayBuffer()))); }
      }
      toast("There is no picture on the clipboard. Copy one, then press Ctrl+V.", "warn");
    } catch { toast("Press Ctrl+V to paste a copied picture.", "warn"); }
  }

  function buildProject(): Project | null {
    const e = editorRef.current, d = docRef.current;
    if (!e || !d) return null;
    const snap = e.snapshot();
    return {
      format: "tekpix", version: 1, appVersion: VERSION, note: "", title: d.title, preset: d.preset,
      canvas: { ...snap.doc },
      images: Object.entries(snap.photos).map(([id, st]) => ({ id, source: st.source, pipeline: st.pipeline })),
      layers: { objects: snap.objects }, sources: [],
    };
  }

  async function saveProject(saveAs = false) {
    const d = docRef.current;
    const pr = buildProject();
    if (!api || !d || !pr) return;
    try {
      let path = saveAs ? null : d.path;
      if (!path) {
        path = await api.pickSave(d.title.replace(/\.(png|jpe?g|webp|bmp|gif|tekpix)$/i, "") + ".tekpix", "project", "tekpix");
        if (!path) return;
        if (!path.toLowerCase().endsWith(".tekpix")) path += ".tekpix";
      }
      const saved = await api.saveProject(path, pr);
      setDoc({ ...d, path: saved, title: d.preset === "photo" ? d.title : baseName(saved).replace(/\.tekpix$/i, "") });
      markDirty(false);
      toast("Saved " + baseName(saved) + ".");
      setSettings(await api.getSettings());
    } catch (e) { fail(e); }
  }

  async function copyNow() {
    const e = editorRef.current;
    if (!api || !e || !docRef.current) return;
    try { const r = await api.copyImage(await e.renderFinal(true), e.regions()); toast(r.message || "Copied to the clipboard."); } catch (err) { fail(err); }
  }

  async function closeWindow() {
    if (!(await confirmDiscard())) return;
    if (api?.desktop) {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().destroy();
    } else window.close();
  }

  async function goHome() {
    if (!(await confirmDiscard())) return;
    setDoc(null);
    markDirty(false);
  }

  // ---------- editing ----------
  function selectTool(t: Tool) {
    const e = editorRef.current;
    if (!e || !docRef.current) return;
    e.setTool(t);
    if (t === "crop") e.startCrop(null);
    setToolState(t);
    bump();
  }

  async function changePipeline(partial: Partial<Pipeline>, label: string, live = false) {
    const e = editorRef.current;
    const id = e?.targetPhoto();
    const st = id ? e?.photos.get(id) : undefined;
    if (!e || !id || !st) return;
    const next = normalizePipeline({ ...st.pipeline, ...partial });
    const turned = partial.rotate !== undefined && (next.rotate - st.pipeline.rotate) % 2 !== 0;
    const job = e.setPipeline(id, next);
    if (live) { commit(label, true); await job; return; }
    await job;
    if (turned && docRef.current?.preset === "photo" && e.photos.size === 1) e.fitDocToPhoto(id);
    commit(label);
  }

  function changeStyle(p: Partial<ToolStyle>) {
    const e = editorRef.current;
    if (!e) return;
    const touched = e.applyStyle(p);
    setStyle({ ...e.style });
    if (touched) commit("Change style", true);
  }

  async function restoreTo(s: Snapshot | undefined) {
    const e = editorRef.current;
    if (!s || !e) return;
    await e.restore(s);
    markDirty(true);
    bump();
  }
  const undo = () => void restoreTo(history.current.undo());
  const redo = () => void restoreTo(history.current.redo());

  // ---------- look previews and estimated size ----------
  const target = ed && doc ? ed.targetPhoto() : null;
  const targetState = target ? ed?.photos.get(target) ?? null : null;
  const lookKey = targetState ? targetState.source + JSON.stringify({ ...targetState.pipeline, look: null, lookStrength: 100 }) : "";
  useEffect(() => {
    if (!api || tab !== "filters" || !targetState) return;
    let alive = true;
    const t = setTimeout(() => { api.lookPreviews(targetState.source, targetState.pipeline, 96).then((l) => { if (alive) setLooks(l); }).catch(() => undefined); }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, tab, lookKey]);

  useEffect(() => {
    const e = editorRef.current;
    if (!api || !e || !doc) { setEstimate(""); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const frame = await e.renderFinal(false);
        const bg = e.doc.background === "transparent" ? "#ffffff" : e.doc.background;
        const r = await api.estimateExport(frame, e.regions(), { format: settings.exportFormat, quality: settings.exportQuality, avifSpeed: settings.avifSpeed, background: bg, targetKb: null });
        if (alive) setEstimate("About " + formatBytes(r.size) + " as " + formatInfo(settings.exportFormat).label);
      } catch { if (alive) setEstimate(""); }
    }, 1200);
    return () => { alive = false; clearTimeout(t); };
  }, [api, doc, tick, settings.exportFormat, settings.exportQuality, settings.avifSpeed]);

  // ---------- files from outside: drop, paste, double-click, second launch ----------
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  const openBytesRef = useRef(openBytes);
  openBytesRef.current = openBytes;

  useEffect(() => {
    if (!api) return;
    const offOpen = api.onOpenFiles((paths) => { for (const p of paths) void openPathRef.current(p); });
    const offDrop = api.onDropFiles((paths) => { for (const p of paths) void openPathRef.current(p); });
    void api.startupFiles().then((paths) => { for (const p of paths) void openPathRef.current(p); }).catch(() => undefined);
    const onPaste = (ev: ClipboardEvent) => {
      if (isTypingTarget(ev.target) || editorRef.current?.isEditingText()) return;
      const item = [...(ev.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      const file = item?.getAsFile();
      if (!file) return;
      ev.preventDefault();
      void file.arrayBuffer().then((b) => openBytesRef.current(file.name || "Pasted picture.png", new Uint8Array(b)));
    };
    const onDragOver = (ev: DragEvent) => { if (!api.desktop) ev.preventDefault(); };
    const onDrop = (ev: DragEvent) => {
      if (api.desktop) return;
      ev.preventDefault();
      for (const f of [...(ev.dataTransfer?.files ?? [])]) void f.arrayBuffer().then((b) => openBytesRef.current(f.name, new Uint8Array(b)));
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => { offOpen(); offDrop(); window.removeEventListener("paste", onPaste); window.removeEventListener("dragover", onDragOver); window.removeEventListener("drop", onDrop); };
  }, [api]);

  // ---------- commands and keyboard ----------
  const hasDoc = !!doc;
  const commands: Command[] = useMemo(() => [
    { id: "new", label: "New canvas", group: "File", keys: "Ctrl+N", run: () => void goHome() },
    { id: "open", label: "Open picture or project…", group: "File", keys: "Ctrl+O", run: () => void openDialog("any") },
    { id: "paste", label: "Paste picture", group: "File", keys: "Ctrl+V", run: () => void pasteButton() },
    { id: "save", label: "Save project", group: "File", keys: "Ctrl+S", run: () => void saveProject(), enabled: hasDoc },
    { id: "saveas", label: "Save project as…", group: "File", keys: "Ctrl+Shift+S", run: () => void saveProject(true), enabled: hasDoc },
    { id: "export", label: "Export…", group: "File", keys: "Ctrl+E", run: () => setModal("export"), enabled: hasDoc },
    { id: "copy", label: "Copy picture to clipboard", group: "File", keys: "Ctrl+Shift+C", run: () => void copyNow(), enabled: hasDoc },
    { id: "undo", label: "Undo", group: "Edit", keys: "Ctrl+Z", run: undo, enabled: hasDoc },
    { id: "redo", label: "Redo", group: "Edit", keys: "Ctrl+Y", run: redo, enabled: hasDoc },
    { id: "dup", label: "Duplicate layer", group: "Edit", keys: "Ctrl+D", run: () => void editorRef.current?.duplicateSelected(), enabled: hasDoc },
    { id: "fit", label: "Fit to window", group: "View", keys: "Ctrl+0", run: () => editorRef.current?.fit(), enabled: hasDoc },
    { id: "z100", label: "Actual size (100%)", group: "View", keys: "Ctrl+1", run: () => editorRef.current?.setZoom(1), enabled: hasDoc },
    { id: "rotl", label: "Rotate photo left", group: "Photo", run: () => void changePipeline({ rotate: ((targetState?.pipeline.rotate ?? 0) + 3) % 4 }, "Rotate left"), enabled: !!targetState },
    { id: "rotr", label: "Rotate photo right", group: "Photo", run: () => void changePipeline({ rotate: ((targetState?.pipeline.rotate ?? 0) + 1) % 4 }, "Rotate right"), enabled: !!targetState },
    { id: "settings", label: "Settings", group: "App", run: () => setModal("settings") },
    { id: "about", label: "About TekPix", group: "App", run: () => setModal("about") },
  ].filter((c) => c.enabled !== false), // eslint-disable-next-line react-hooks/exhaustive-deps
  [hasDoc, tick, api]);

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && k === "k") { e.preventDefault(); setModal((m) => (m === "palette" ? null : "palette")); return; }
    if (modal || link) return;
    if (ctrl && k === "o") { e.preventDefault(); void openDialog("any"); return; }
    if (ctrl && k === "n") { e.preventDefault(); void goHome(); return; }
    const edt = editorRef.current;
    if (!edt || !docRef.current) return;
    if (isTypingTarget(e.target) || edt.isEditingText()) return;
    if (ctrl && k === "s") { e.preventDefault(); void saveProject(e.shiftKey); return; }
    if (ctrl && k === "e") { e.preventDefault(); setModal("export"); return; }
    if (ctrl && e.shiftKey && k === "c") { e.preventDefault(); void copyNow(); return; }
    if (ctrl && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && k === "y") { e.preventDefault(); redo(); return; }
    if (ctrl && k === "d") { e.preventDefault(); void edt.duplicateSelected(); return; }
    if (ctrl && k === "0") { e.preventDefault(); edt.autoFit = true; edt.fit(); return; }
    if (ctrl && k === "1") { e.preventDefault(); edt.autoFit = false; edt.setZoom(1); return; }
    if (ctrl && (k === "=" || k === "+")) { e.preventDefault(); edt.autoFit = false; edt.zoomStep(1); return; }
    if (ctrl && k === "-") { e.preventDefault(); edt.autoFit = false; edt.zoomStep(-1); return; }
    if (ctrl) return;
    if (k === "enter" && edt.cropping) { e.preventDefault(); if (edt.applyCrop()) selectTool("select"); return; }
    if (k === "escape") { if (edt.cropping) { edt.cancelCrop(); selectTool("select"); } else { edt.canvas.discardActiveObject(); edt.canvas.requestRenderAll(); bump(); } return; }
    if (k === "delete" || k === "backspace") { if (edt.deleteSelected()) e.preventDefault(); return; }
    if (k.startsWith("arrow")) {
      const d = e.shiftKey ? 10 : 1;
      const [dx, dy] = k === "arrowleft" ? [-d, 0] : k === "arrowright" ? [d, 0] : k === "arrowup" ? [0, -d] : [0, d];
      if (edt.nudge(dx, dy)) e.preventDefault();
      return;
    }
    if (k === " ") { edt.spaceDown = true; return; }
    if (!e.altKey && e.key.length === 1) { const t = toolForKey(e.key); if (t) { e.preventDefault(); selectTool(t); } }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => { if (e.key === " " && editorRef.current) editorRef.current.spaceDown = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  // ---------- render ----------
  const layers = ed && doc ? ed.layers() : [];
  const selected = ed && doc ? ed.selectedKinds() : [];
  const docSize = ed?.doc ?? { width: 0, height: 0, background: "#ffffff" };
  const metaList = ed ? [...ed.photos.values()].map((p) => metas.current.get(p.source)).filter((m): m is MetaSummary => !!m) : [];
  const label = doc ? (doc.preset === "photo" || doc.path ? doc.title : presetLabel(doc.preset) + " " + docSize.width + "×" + docSize.height) : "";

  return (
    <div className={"app" + (api ? "" : " loading")}>
      <TitleBar label={label} dirty={dirty} onSettings={() => setModal("settings")} onAbout={() => setModal("about")} onClose={() => void closeWindow()} />
      {updateBanner ? (
        <Banner tone="info" onDismiss={() => setUpdateBanner(false)} actions={<button className="btn small" onClick={() => { setUpdateBanner(false); setLink(LINKS.releases); }}>Open releases page…</button>}>
          Update reminder: you are on TekPix {VERSION}. Want to look for a newer version?
        </Banner>
      ) : null}
      <div className={"shell" + (doc ? "" : " empty")}>
        {doc ? <ToolRail tool={tool} onTool={selectTool} /> : null}
        <main className="stage">
          {doc ? (
            <div className="stage-top">
              <ToolOptions tool={tool} style={style} selected={selected} doc={docSize} photo={targetState ? { pipeline: targetState.pipeline, name: targetState.name } : null}
                onStyle={changeStyle} onCropRatio={(r) => editorRef.current?.startCrop(r)}
                onApplyCrop={() => { if (editorRef.current?.applyCrop()) selectTool("select"); }}
                onCancelCrop={() => { editorRef.current?.cancelCrop(); selectTool("select"); }}
                onPipeline={(p, l, live) => void changePipeline(p, l, live)}
                onResize={(w, h, scale) => editorRef.current?.resizeDoc(w, h, scale)}
                onBackground={(bg) => { editorRef.current?.setBackground(bg); commit("Background", true); }}
                onPlace={(m) => { if (target) editorRef.current?.placePhoto(target, m); }}
                onFitToPhoto={() => { if (target) { editorRef.current?.fitDocToPhoto(target); commit("Canvas to photo size"); } }} />
              <div className="stage-actions">
                <button className="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!history.current.canUndo} onClick={undo}><Icon name="undo" /></button>
                <button className="icon-btn" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!history.current.canRedo} onClick={redo}><Icon name="redo" /></button>
                <button className="icon-btn" aria-label="Add picture" title="Add a picture (Ctrl+O)" onClick={() => void openDialog("image")}><Icon name="image" /></button>
                <button className="icon-btn" aria-label="Save project" title="Save project (Ctrl+S)" onClick={() => void saveProject()}><Icon name="save" /></button>
                <button className="btn" onClick={() => setModal("export")}><Icon name="export" />Export</button>
              </div>
            </div>
          ) : null}
          <div className="desk" ref={hostRef} data-testid="desk" />
        </main>
        {doc ? (
          <Inspector tab={tab} onTab={setTab} photo={targetState && target ? { id: target, name: targetState.name, pipeline: targetState.pipeline } : null}
            onPipeline={(p, l, live) => void changePipeline(p, l, live)} looks={looks} layers={layers}
            onLayer={(a, id) => {
              const e = editorRef.current;
              if (!e) return;
              if (a === "select") e.selectLayer(id); else if (a === "up") e.moveLayer(id, 1); else if (a === "down") e.moveLayer(id, -1);
              else if (a === "visible") e.toggleVisible(id); else if (a === "lock") e.toggleLock(id); else e.deleteLayer(id);
              bump();
            }}
            history={{ labels: history.current.labels, index: history.current.index }} onJump={(i) => void restoreTo(history.current.jump(i))} />
        ) : null}
      </div>
      {doc ? <StatusBar preset={presetLabel(doc.preset)} width={docSize.width} height={docSize.height} zoom={zoom} estimate={estimate}
        onZoom={(d) => { const e = editorRef.current; if (e) { e.autoFit = false; e.zoomStep(d); } }} onFit={() => { const e = editorRef.current; if (e) { e.autoFit = true; e.fit(); } }} /> : null}

      {!doc && api ? (
        <Welcome recent={settings.rememberRecent ? settings.recent : []}
          onPreset={(p: Preset) => void newCanvas(p.id, p.width, p.height)} onCustom={(w, h) => void newCanvas("custom", w, h)}
          onOpen={() => void openDialog("image")} onPaste={() => void pasteButton()} onOpenProject={() => void openDialog("project")} onRecent={(p) => void openPath(p)} />
      ) : null}

      {modal === "palette" ? <CommandPalette commands={commands} onClose={() => setModal(null)} /> : null}
      {modal === "settings" ? <SettingsDialog settings={settings} onChange={updateSettings} onClose={() => setModal(null)}
        onClearData={() => { if (!api) return; void api.ask("Remove your TekPix settings and recent files list from this computer?", "Clear local data", "Clear", "Cancel").then((ok) => ok ? api.clearLocalData().then((s) => { setSettings(s); toast("Local data cleared."); }) : undefined).catch(fail); }} /> : null}
      {modal === "about" && api ? <AboutDialog api={api} updateCheck={settings.updateCheck} onLink={(u) => setLink(u)} onClose={() => setModal(null)} /> : null}
      {modal === "export" && api && ed && doc ? (
        <ExportModal api={api} settings={settings} title={doc.title} background={ed.doc.background} metas={metaList}
          frame={(exact) => ed.renderFinal(exact)} regions={() => ed.regions()} onDone={(m) => toast(m)} onError={fail} onClose={() => setModal(null)} />
      ) : null}
      {link ? <LinkConfirm url={link} onOpen={(u) => void api?.openExternal(u).catch(fail)} onClose={() => setLink(null)} /> : null}
      <Toasts items={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </div>
  );
}

