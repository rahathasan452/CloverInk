function cloneSnapshot<T>(value: T): T {
  if (typeof window !== 'undefined' && typeof window.structuredClone === 'function') {
    return window.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export class HistoryManager<T> {
  private past: Array<{ id: number; state: T }> = [];
  private future: Array<{ id: number; state: T }> = [];
  private current: T;
  private nextId = 1;
  private currentId = 1;
  private savedId = 1;
  private maxDepth: number;

  constructor(initialState: T, maxDepth = 100) {
    this.maxDepth = maxDepth;
    this.current = cloneSnapshot(initialState);
    const id = this.nextId++;
    this.currentId = id;
    this.savedId = id;
  }

  getCurrent(): T {
    return cloneSnapshot(this.current);
  }

  markSaved(): void {
    this.savedId = this.currentId;
  }

  isAtSavedState(): boolean {
    return this.currentId === this.savedId;
  }

  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.current = cloneSnapshot(state);
    const id = this.nextId++;
    this.currentId = id;
    this.savedId = id;
  }

  push(nextState: T): void {
    this.past.push({ id: this.currentId, state: this.current });
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.current = cloneSnapshot(nextState);
    this.currentId = this.nextId++;
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push({ id: this.currentId, state: this.current });
    this.current = prev.state;
    this.currentId = prev.id;
    return cloneSnapshot(this.current);
  }

  redo(): T | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push({ id: this.currentId, state: this.current });
    this.current = next.state;
    this.currentId = next.id;
    return cloneSnapshot(this.current);
  }
}
