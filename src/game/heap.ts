/** Max-heap of tiles keyed by priority. */
export class TileHeap {
  private tiles: number[] = [];
  private prio: number[] = [];
  get size(): number {
    return this.tiles.length;
  }
  push(tile: number, priority: number): void {
    const t = this.tiles, p = this.prio;
    let i = t.length;
    t.push(tile); p.push(priority);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (p[parent] >= priority) break;
      t[i] = t[parent]; p[i] = p[parent];
      i = parent;
    }
    t[i] = tile; p[i] = priority;
  }
  pop(): number {
    const t = this.tiles, p = this.prio;
    const top = t[0];
    const lastT = t.pop()!, lastP = p.pop()!;
    const n = t.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mp = lastP;
        if (l < n && p[l] > mp) { m = l; mp = p[l]; }
        if (r < n && p[r] > mp) { m = r; mp = p[r]; }
        if (m === i) break;
        t[i] = t[m]; p[i] = p[m];
        i = m;
      }
      t[i] = lastT; p[i] = lastP;
    }
    return top;
  }
  clear(): void {
    this.tiles.length = 0;
    this.prio.length = 0;
  }
}
