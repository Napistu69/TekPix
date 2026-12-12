import type { Tool } from "../lib/editor";
import { TOOLS } from "../lib/shortcuts";
import { Icon } from "./Icon";

export function ToolRail({ tool, onTool }: { tool: Tool; onTool(t: Tool): void }) {
  let last = "";
  return (
    <nav className="rail glass" aria-label="Tools">
      {TOOLS.map((t) => {
        const sep = last && last !== t.group;
        last = t.group;
        return (
          <span key={t.id} className="rail-slot">
            {sep ? <span className="rail-sep" /> : null}
            <button className={"rail-btn" + (tool === t.id ? " on" : "") + (t.id === "redact" ? " redact" : "")} aria-pressed={tool === t.id}
              aria-label={t.label + " (" + t.key + ")"} title={t.label + " (" + t.key + ") — " + t.hint} onClick={() => onTool(t.id)}>
              <Icon name={t.icon} />
            </button>
          </span>
        );
      })}
    </nav>
  );
}
