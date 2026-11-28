// 撤销 / 重做（2026-11-28，情绪板标注用）：每做完一次改动记一份快照，撤销、重做就是在快照之间来回。
// 状态小（一个情绪板的标注），整份复制最简单可靠；最多记 max 步，再多丢掉最早的。
// commit 时内容和上一份一样就不记（比如拖了一下又放回原处、改字没改动）。

export class SnapshotHistory<T> {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private current: string;

  constructor(initial: T, private max = 100) {
    this.current = JSON.stringify(initial);
  }

  /** 换了对象（另一个情绪板）：清空历史，从这个状态开始 */
  reset(state: T): void {
    this.undoStack = [];
    this.redoStack = [];
    this.current = JSON.stringify(state);
  }

  /** 做完一次改动后调用：记下改动前的样子；有新改动就不能再重做了。返回是否真的记了 */
  commit(state: T): boolean {
    const next = JSON.stringify(state);
    if (next === this.current) return false;
    this.undoStack.push(this.current);
    if (this.undoStack.length > this.max) this.undoStack.shift();
    this.current = next;
    this.redoStack = [];
    return true;
  }

  /** 撤销：返回上一份状态（新对象），没有返回 null */
  undo(): T | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(this.current);
    this.current = prev;
    return JSON.parse(prev) as T;
  }

  /** 重做：返回下一份状态（新对象），没有返回 null */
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
