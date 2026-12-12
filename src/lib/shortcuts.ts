import type { Tool } from "./editor";

/** Left tool rail, in order, with one-letter shortcuts. */
export const TOOLS: { id: Tool; label: string; icon: string; key: string; group: "edit" | "draw" | "hide"; hint: string }[] = [
  { id: "select", label: "Select", icon: "select", key: "V", group: "edit", hint: "Pick, move, resize and turn layers" },
  { id: "crop", label: "Crop", icon: "crop", key: "C", group: "edit", hint: "Crop the canvas" },
  { id: "rotate", label: "Rotate / Straighten", icon: "rotate", key: "R", group: "edit", hint: "Turn, flip or straighten the photo" },
  { id: "resize", label: "Resize", icon: "resize", key: "S", group: "edit", hint: "Canvas size, fit or fill the photo" },
  { id: "text", label: "Text", icon: "text", key: "T", group: "draw", hint: "Click to add text" },
  { id: "rect", label: "Rectangle", icon: "rect", key: "U", group: "draw", hint: "Drag to draw (Shift = square)" },
  { id: "ellipse", label: "Ellipse", icon: "ellipse", key: "O", group: "draw", hint: "Drag to draw (Shift = circle)" },
  { id: "line", label: "Line", icon: "line", key: "L", group: "draw", hint: "Drag to draw" },
  { id: "arrow", label: "Arrow", icon: "arrow", key: "A", group: "draw", hint: "Drag from tail to point" },
  { id: "step", label: "Numbered step", icon: "step", key: "N", group: "draw", hint: "Click to drop 1, 2, 3…" },
  { id: "blur", label: "Soft blur", icon: "blur", key: "B", group: "hide", hint: "Drag over something to blur it" },
  { id: "pixelate", label: "Pixelate", icon: "pixelate", key: "P", group: "hide", hint: "Drag over something to pixelate it" },
  { id: "redact", label: "Redact", icon: "redact", key: "X", group: "hide", hint: "Drag to black out for good (burned in on export)" },
];

export function toolForKey(key: string): Tool | null {
  const k = key.toUpperCase();
  return TOOLS.find((t) => t.key === k)?.id ?? null;
}

/** Keys that should not trigger shortcuts: typing in a field. */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (!t || !(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
}

export const SHORTCUTS: [string, string][] = [
  ["Ctrl+N", "New canvas"], ["Ctrl+O", "Open picture or project"], ["Ctrl+V", "Paste a picture"], ["Ctrl+S", "Save project"],
  ["Ctrl+E", "Export"], ["Ctrl+Shift+C", "Copy picture to clipboard"], ["Ctrl+Z / Ctrl+Y", "Undo / Redo"], ["Ctrl+D", "Duplicate layer"],
  ["Delete", "Delete layer"], ["Arrows", "Nudge (Shift = 10px)"], ["Ctrl+0", "Fit to window"], ["Ctrl+1", "Actual size"],
  ["Ctrl + / -", "Zoom"], ["Space + drag", "Pan"], ["Ctrl+K", "Quick commands"], ["Enter / Esc", "Apply / cancel crop"],
];
