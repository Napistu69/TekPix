import { describe, expect, it, vi } from "vitest";
import libRs from "../../src-tauri/src/lib.rs?raw";

const calls: { cmd: string; args: unknown; options: unknown }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown, options?: unknown) => {
    calls.push({ cmd, args, options });
    if (cmd === "render_image") { const b = new Uint8Array(8 + 4); b[0] = 1; b[4] = 1; return b.buffer; }
    if (cmd.endsWith("settings") || cmd === "clear_local_data") return {};
    if (cmd === "copy_image") return { size: 8, quality: 100, fits: true, message: "Copied 1 x 1 picture.", path: null, preview: "data:image/png;base64,iVBORw0KGgo=" };
    return [];
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null), save: vi.fn(async () => null), ask: vi.fn(async () => true) }));

const written: { types: string[]; blob: Blob }[] = [];
class FakeClipboardItem {
  constructor(public items: Record<string, Promise<Blob>>) {}
}
vi.stubGlobal("ClipboardItem", FakeClipboardItem);
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { write: async (items: FakeClipboardItem[]) => { for (const i of items) for (const [t, b] of Object.entries(i.items)) written.push({ types: [t], blob: await b }); } },
});

import { COMMANDS, LINKS, RAW_COMMANDS, mockApi, tauriApi, type Api } from "./api";
import { defaultPipeline } from "./pipeline";

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** The commands lib.rs registers, with each one's parameter names as the window must send them. */
function rustCommands(): Map<string, { params: string[]; raw: boolean }> {
  const handler = /generate_handler!\[([^\]]*)\]/.exec(libRs)![1].split(",").map((s) => s.trim()).filter(Boolean);
  const out = new Map<string, { params: string[]; raw: boolean }>();
  for (const name of handler) {
    const m = new RegExp("fn " + name + "\\(([^)]*)\\)").exec(libRs);
    if (!m) throw new Error("no fn " + name);
    const all = m[1].split(",").map((p) => p.trim()).filter(Boolean);
    const raw = all.some((p) => /:\s*Request</.test(p));
    const params = all.filter((p) => !/:\s*(State<|AppHandle|Request<)/.test(p)).map((p) => camel(p.split(":")[0].trim()));
    out.set(name, { params, raw });
  }
  return out;
}

/** Fields of a Rust struct, as the JSON header must name them. */
function structFields(name: string): string[] {
  const body = new RegExp("struct " + name + " \\{([^}]*)\\}").exec(libRs)![1];
  return [...body.matchAll(/(?:pub )?([a-z_]+):/g)].map((m) => camel(m[1]));
}

const bmp = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
const opts = { format: "png" as const, quality: 85, avifSpeed: 6, background: "#ffffff", targetKb: null };
const SAMPLE: Record<string, unknown[]> = {
  openImage: ["a.jpg"], openImageBytes: ["Pasted ॐ.png", new Uint8Array([1, 2])], renderImage: ["s1", defaultPipeline(), null, null, 2048],
  lookPreviews: ["s1", defaultPipeline(), 96], exportImage: [bmp, [], opts, "C:\\out.png"], estimateExport: [bmp, [], opts], previewExport: [bmp, [], 640],
  copyImage: [bmp, []], saveProject: ["p.tekpix", {}], openProject: ["p.tekpix"], releaseSources: [["s1"]], openExternal: [LINKS.github],
  getSettings: [], setSettings: [{}], clearLocalData: [], startupFiles: [], appInfo: [],
};

function header(options: unknown): Record<string, unknown> {
  const h = (options as { headers: Record<string, string> }).headers["x-tekpix"];
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(h), (c) => c.charCodeAt(0))));
}

describe("the bridge to the Rust side", () => {
  it("covers all 17 commands in lib.rs, no more and no fewer", () => {
    const rust = rustCommands();
    expect(rust.size).toBe(17);
    expect(Object.keys(COMMANDS)).toHaveLength(17);
    expect(new Set(Object.values(COMMANDS))).toEqual(new Set(rust.keys()));
    expect(RAW_COMMANDS).toEqual(new Set([...rust].filter(([, v]) => v.raw).map(([k]) => k)));
  });

  it("sends every argument under the exact name Rust expects", async () => {
    const api = await tauriApi();
    const rust = rustCommands();
    const frameFields = new Set(structFields("FrameOptions"));
    const namedFields = new Set(structFields("NamedBytes"));
    for (const [method, cmd] of Object.entries(COMMANDS)) {
      calls.length = 0;
      await (api[method as keyof Api] as (...a: unknown[]) => Promise<unknown>)(...SAMPLE[method]);
      const call = calls.find((c) => c.cmd === cmd);
      expect(call, method).toBeTruthy();
      if (RAW_COMMANDS.has(cmd)) {
        expect(call!.args, cmd).toBeInstanceOf(Uint8Array);
        const keys = Object.keys(header(call!.options));
        const allowed = cmd === "open_image_bytes" ? namedFields : frameFields;
        for (const k of keys) expect(allowed.has(k), cmd + " header " + k).toBe(true);
      } else {
        expect(Object.keys((call!.args as Record<string, unknown>) ?? {}).sort(), cmd).toEqual([...rust.get(cmd)!.params].sort());
      }
    }
  });

  it("keeps non-English file names intact in headers", async () => {
    const api = await tauriApi();
    calls.length = 0;
    await api.openImageBytes("Napištu ॐ.png", new Uint8Array([1]));
    expect(header(calls[0].options).name).toBe("Napištu ॐ.png");
  });

  it("only allows TekPix's own links, matching lib.rs", () => {
    const rs = /LINKS: \[&str; 3\] = \[([^\]]+)\]/.exec(libRs)![1].match(/"([^"]+)"/g)!.map((s) => s.slice(1, -1));
    expect(rs).toEqual([LINKS.github, LINKS.releases, LINKS.overseer]);
    expect(LINKS.github).toBe("https://github.com/Napistu69/TekPix");
    expect(LINKS.overseer).toBe("https://overseer.ae");
  });

  it("registers no network, shell or http plugin", () => {
    const uses = libRs.match(/tauri_plugin_[a-z_]+/g) ?? [];
    for (const u of uses) expect(["tauri_plugin_dialog", "tauri_plugin_single_instance", "tauri_plugin_opener"]).toContain(u);
  });
});

describe("copy to clipboard", () => {
  it("puts the burned-in PNG from Rust on the clipboard as image/png", async () => {
    const api = await tauriApi();
    written.length = 0;
    const r = await api.copyImage({ width: 1, height: 1, rgba: new Uint8ClampedArray(4) }, [{ kind: "redact", x: 0, y: 0, w: 1, h: 1, strength: 0, color: "#000000" }]);
    expect(r.message).toBe("Copied 1 x 1 picture.");
    expect(r.preview).toBeNull();
    expect(written).toHaveLength(1);
    expect(written[0].types).toEqual(["image/png"]);
    expect([...new Uint8Array(await written[0].blob.arrayBuffer())].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});

describe("the preview backend", () => {
  it("implements every command and starts with safe defaults", async () => {
    const api = mockApi();
    for (const m of Object.keys(COMMANDS)) expect(typeof api[m as keyof Api], m).toBe("function");
    const s = await api.getSettings();
    expect(s.updateCheck).toBe(false);
    expect(s.theme).toBe("ember");
    const o = await api.openImageBytes("x.png", new Uint8Array());
    const b = await api.renderImage(o.id, defaultPipeline(), null, null, 100);
    expect(Math.max(b.width, b.height)).toBe(100);
  });
});
