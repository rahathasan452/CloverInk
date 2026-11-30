function cloneSnapshot<T>(value: T): T {
  if (typeof window !== 'undefined' && typeof window.structuredClone === 'function') {
    return window.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export class HistoryManager<T> {
  private past: T[] = [];
  private future: T[] = [];
  private current: T;
  private maxDepth: number;

  constructor(initialState: T, maxDepth = 100) {
    this.maxDepth = maxDepth;
    this.current = cloneSnapshot(initialState);
  }

  getCurrent(): T {
    return cloneSnapshot(this.current);
  }

  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.current = cloneSnapshot(state);
  }

  push(nextState: T): void {
    this.past.push(this.current);
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.current = cloneSnapshot(nextState);
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): T | null {
    if (this.past.length === 0) return null;
    this.future.push(this.current);
    this.current = this.past.pop() as T;
    return cloneSnapshot(this.current);
  }

  redo(): T | null {
    if (this.future.length === 0) return null;
    this.past.push(this.current);
    this.current = this.future.pop() as T;
    return cloneSnapshot(this.current);
  }
}
