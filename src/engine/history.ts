// Snapshot-based undo and redo

export class SnapshotHistory<T> {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private current: string;

  constructor(initial: T, private max = 100) {
    this.current = JSON.stringify(initial);
  }

  reset(state: T): void {
    this.undoStack = [];
    this.redoStack = [];
    this.current = JSON.stringify(state);
  }

  commit(state: T): boolean {
    const next = JSON.stringify(state);
    if (next === this.current) return false;
    this.undoStack.push(this.current);
    if (this.undoStack.length > this.max) this.undoStack.shift();
    this.current = next;
    this.redoStack = [];
    return true;
  }

  undo(): T | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(this.current);
    this.current = prev;
    return JSON.parse(prev) as T;
  }

  redo(): T | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(this.current);
    this.current = next;
    return JSON.parse(next) as T;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
