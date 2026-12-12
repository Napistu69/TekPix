// Undo and redo: a list of snapshots with a cursor. Each entry has a short label for the
// History tab. Capped so memory stays small.
export interface Entry<T> { label: string; state: T }

export class History<T> {
  private entries: Entry<T>[] = [];
  private cursor = -1;
  constructor(private limit = 100) {}

  /** Start over with one state (new canvas or opened project). */
  reset(label: string, state: T): void {
    this.entries = [{ label, state }];
    this.cursor = 0;
  }

  /** Record a new state; anything that had been undone is dropped. */
  push(label: string, state: T): void {
    this.entries = this.entries.slice(0, this.cursor + 1);
    this.entries.push({ label, state });
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
    this.cursor = this.entries.length - 1;
  }

  /** Replace the latest state without adding a step (e.g. dragging a slider). */
  amend(state: T): void {
    if (this.cursor >= 0) this.entries[this.cursor] = { ...this.entries[this.cursor], state };
  }

  get canUndo(): boolean { return this.cursor > 0; }
  get canRedo(): boolean { return this.cursor < this.entries.length - 1; }
  get index(): number { return this.cursor; }
  get current(): T | undefined { return this.entries[this.cursor]?.state; }
  get labels(): string[] { return this.entries.map((e) => e.label); }

  undo(): T | undefined {
    if (!this.canUndo) return undefined;
    this.cursor -= 1;
    return this.entries[this.cursor].state;
  }

  redo(): T | undefined {
    if (!this.canRedo) return undefined;
    this.cursor += 1;
    return this.entries[this.cursor].state;
  }

  jump(i: number): T | undefined {
    if (i < 0 || i >= this.entries.length) return undefined;
    this.cursor = i;
    return this.entries[i].state;
  }
}
