/** Simple in-memory fixed-window counter (per process). Used for abuse limits, not as the only control. */
export class WindowCounter {
  private readonly hits = new Map<string, { count: number; start: number }>();
  constructor(private readonly windowMs: number) {}

  count(key: string): number {
    const h = this.hits.get(key);
    if (!h || Date.now() - h.start > this.windowMs) return 0;
    return h.count;
  }

  add(key: string): void {
    const h = this.hits.get(key);
    if (!h || Date.now() - h.start > this.windowMs) this.hits.set(key, { count: 1, start: Date.now() });
    else h.count++;
    if (this.hits.size > 50_000) this.sweep();
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.hits) if (now - v.start > this.windowMs) this.hits.delete(k);
  }
}
