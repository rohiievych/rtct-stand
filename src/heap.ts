// Minimal binary min-heap keyed by time; ties are broken by insertion order (deterministic).
export class EventQueue<T> {
  private t: number[] = [];
  private s: number[] = [];
  private v: T[] = [];
  private seq = 0;

  get size(): number {
    return this.v.length;
  }

  peekTime(): number {
    return this.v.length ? this.t[0] : Number.POSITIVE_INFINITY;
  }

  push(time: number, value: T): void {
    this.t.push(time);
    this.s.push(this.seq++);
    this.v.push(value);
    let i = this.v.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): { time: number; value: T } | undefined {
    if (!this.v.length) return undefined;
    const out = { time: this.t[0], value: this.v[0] };
    const last = this.v.length - 1;
    this.swap(0, last);
    this.t.pop();
    this.s.pop();
    this.v.pop();
    let i = 0;
    const n = this.v.length;
    while (true) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return out;
  }

  private less(a: number, b: number): boolean {
    return this.t[a] < this.t[b] || (this.t[a] === this.t[b] && this.s[a] < this.s[b]);
  }

  private swap(a: number, b: number): void {
    [this.t[a], this.t[b]] = [this.t[b], this.t[a]];
    [this.s[a], this.s[b]] = [this.s[b], this.s[a]];
    [this.v[a], this.v[b]] = [this.v[b], this.v[a]];
  }
}
