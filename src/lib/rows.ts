// Row building: turn line-level diff operations into display rows.
// Pure functions, no DOM.

// Side-by-side row types.
export const ROW_EQUAL = 0;
export const ROW_CHANGE = 1; // a removed line paired with an added line
export const ROW_DEL = 2; // left only
export const ROW_ADD = 3; // right only
export const ROW_IGN_LEFT = 4; // left line left out of the comparison
export const ROW_IGN_RIGHT = 5;
export const ROW_IGN_BOTH = 6;

// Operation types in `ops` ({ t, n }).
export const OP_EQUAL = 0;
export const OP_DEL = 2;
export const OP_ADD = 3;

export type OpType = typeof OP_EQUAL | typeof OP_DEL | typeof OP_ADD;
export interface Op {
  t: OpType;
  n: number;
}

/** Rows (side by side) or entries (unified): parallel typed arrays. */
export interface Rows {
  type: Uint8Array;
  left: Int32Array;
  right: Int32Array;
  length: number;
}

export function isUnchangedType(t: number | undefined): boolean {
  return t === ROW_EQUAL || t === ROW_IGN_LEFT || t === ROW_IGN_RIGHT || t === ROW_IGN_BOTH;
}

class Grow {
  private readonly t: number[] = [];
  private readonly l: number[] = [];
  private readonly r: number[] = [];

  push(t: number, l: number, r: number): void {
    this.t.push(t);
    this.l.push(l);
    this.r.push(r);
  }

  done(): Rows {
    return { type: Uint8Array.from(this.t), left: Int32Array.from(this.l), right: Int32Array.from(this.r), length: this.t.length };
  }
}

// ops are in "compared order" index space; orderA/orderB map them to line indexes.
export function buildBaseRows(ops: readonly Op[], orderA: Int32Array, orderB: Int32Array): Rows {
  const g = new Grow();
  let a = 0;
  let b = 0;
  let k = 0;
  while (k < ops.length) {
    const op = ops[k]!;
    if (op.t === OP_EQUAL) {
      for (let j = 0; j < op.n; j++) g.push(ROW_EQUAL, orderA[a + j]!, orderB[b + j]!);
      a += op.n;
      b += op.n;
      k++;
      continue;
    }
    // A run of non-equal ops: collect every removed and added line.
    let dels = 0;
    let adds = 0;
    while (k < ops.length && ops[k]!.t !== OP_EQUAL) {
      if (ops[k]!.t === OP_DEL) dels += ops[k]!.n;
      else adds += ops[k]!.n;
      k++;
    }
    const pairs = Math.min(dels, adds);
    for (let j = 0; j < pairs; j++) g.push(ROW_CHANGE, orderA[a + j]!, orderB[b + j]!);
    for (let j = pairs; j < dels; j++) g.push(ROW_DEL, orderA[a + j]!, -1);
    for (let j = pairs; j < adds; j++) g.push(ROW_ADD, -1, orderB[b + j]!);
    a += dels;
    b += adds;
  }
  return g.done();
}

// Put lines that were left out of the comparison back in place, so the user
// still sees them (dimmed). Only meaningful when line order was kept.
export function interleaveIgnored(base: Rows, ignoredA: Uint8Array, ignoredB: Uint8Array): Rows {
  const listA: number[] = [];
  const listB: number[] = [];
  for (let i = 0; i < ignoredA.length; i++) if (ignoredA[i]) listA.push(i);
  for (let i = 0; i < ignoredB.length; i++) if (ignoredB[i]) listB.push(i);
  if (!listA.length && !listB.length) return base;
  const g = new Grow();
  let ia = 0;
  let ib = 0;
  function flush(limA: number, limB: number): void {
    const pa: number[] = [];
    const pb: number[] = [];
    while (ia < listA.length && listA[ia]! < limA) pa.push(listA[ia++]!);
    while (ib < listB.length && listB[ib]! < limB) pb.push(listB[ib++]!);
    const m = Math.min(pa.length, pb.length);
    for (let j = 0; j < m; j++) g.push(ROW_IGN_BOTH, pa[j]!, pb[j]!);
    for (let j = m; j < pa.length; j++) g.push(ROW_IGN_LEFT, pa[j]!, -1);
    for (let j = m; j < pb.length; j++) g.push(ROW_IGN_RIGHT, -1, pb[j]!);
  }
  for (let r = 0; r < base.length; r++) {
    const L = base.left[r]!;
    const R = base.right[r]!;
    flush(L >= 0 ? L : -1, R >= 0 ? R : -1);
    g.push(base.type[r]!, L, R);
  }
  flush(Infinity, Infinity);
  return g.done();
}

export interface RowStats {
  equal: number;
  changed: number;
  deleted: number;
  added: number;
  ignoredLeft: number;
  ignoredRight: number;
  similarity: number;
}

export function rowStats(rows: Rows, comparedA: number, comparedB: number): RowStats {
  let equal = 0;
  let changed = 0;
  let deleted = 0;
  let added = 0;
  let ignoredLeft = 0;
  let ignoredRight = 0;
  for (let i = 0; i < rows.length; i++) {
    switch (rows.type[i]) {
      case ROW_EQUAL: equal++; break;
      case ROW_CHANGE: changed++; break;
      case ROW_DEL: deleted++; break;
      case ROW_ADD: added++; break;
      case ROW_IGN_LEFT: ignoredLeft++; break;
      case ROW_IGN_RIGHT: ignoredRight++; break;
      case ROW_IGN_BOTH: ignoredLeft++; ignoredRight++; break;
      default: break;
    }
  }
  const total = comparedA + comparedB;
  const similarity = total === 0 ? 100 : (200 * equal) / total;
  return { equal, changed, deleted, added, ignoredLeft, ignoredRight, similarity };
}

// Unified view entries. kind: ROW_EQUAL, ROW_DEL ('-'), ROW_ADD ('+') or an IGN kind.
// For DEL/ADD entries that came from a changed pair, the other field holds the
// partner line (used for word/char highlighting); otherwise -1.
export function buildUnified(rows: Rows): Rows {
  const kind: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  const run: number[] = [];
  function flushRun(): void {
    if (!run.length) return;
    for (const r of run) {
      if (rows.type[r] !== ROW_ADD) {
        kind.push(ROW_DEL);
        left.push(rows.left[r]!);
        right.push(rows.type[r] === ROW_CHANGE ? rows.right[r]! : -1);
      }
    }
    for (const r of run) {
      if (rows.type[r] !== ROW_DEL) {
        kind.push(ROW_ADD);
        right.push(rows.right[r]!);
        left.push(rows.type[r] === ROW_CHANGE ? rows.left[r]! : -1);
      }
    }
    run.length = 0;
  }
  for (let r = 0; r < rows.length; r++) {
    const t = rows.type[r]!;
    if (t === ROW_CHANGE || t === ROW_DEL || t === ROW_ADD) {
      run.push(r);
      continue;
    }
    flushRun();
    kind.push(t);
    left.push(rows.left[r]!);
    right.push(rows.right[r]!);
  }
  flushRun();
  return { type: Uint8Array.from(kind), left: Int32Array.from(left), right: Int32Array.from(right), length: kind.length };
}

export interface Gap {
  key: number;
  start: number;
  end: number;
  /** Hidden range is [hideStart, hideEnd). */
  hideStart: number;
  hideEnd: number;
}

export interface Expansion {
  top: number;
  bottom: number;
  all: boolean;
}

export type ExpandedMap = Map<number, Expansion>;

export interface Display {
  /** >= 0 is an entry index, < 0 is gap number -(g + 1). */
  items: Int32Array;
  gaps: Gap[];
  /** Item positions where a change block starts. */
  changeStarts: Int32Array;
}

export interface DisplayOptions {
  collapse?: boolean;
  context?: number;
  expanded?: ExpandedMap;
}

// Collapse unchanged regions. expanded: Map key -> { top, bottom, all } (lines revealed by the user).
export function buildDisplay(entries: Rows, { collapse = true, context = 3, expanded = new Map() }: DisplayOptions = {}): Display {
  const n = entries.length;
  const type = entries.type;
  const items: number[] = [];
  const gaps: Gap[] = [];
  const ctx = Math.max(0, context | 0);
  let i = 0;
  while (i < n) {
    if (!isUnchangedType(type[i])) {
      items.push(i);
      i++;
      continue;
    }
    let e = i;
    while (e < n && isUnchangedType(type[e])) e++;
    const ex = expanded.get(i) || { top: 0, bottom: 0, all: false };
    const top = (i === 0 ? 0 : ctx) + ex.top;
    const bottom = (e === n ? 0 : ctx) + ex.bottom;
    const hideStart = i + top;
    const hideEnd = e - bottom;
    if (!collapse || ex.all || hideEnd - hideStart <= 1) {
      for (let j = i; j < e; j++) items.push(j);
    } else {
      for (let j = i; j < hideStart; j++) items.push(j);
      gaps.push({ key: i, start: i, end: e, hideStart, hideEnd });
      items.push(-gaps.length);
      for (let j = hideEnd; j < e; j++) items.push(j);
    }
    i = e;
  }
  const starts: number[] = [];
  for (let p = 0; p < items.length; p++) {
    const it = items[p]!;
    if (it < 0 || isUnchangedType(type[it])) continue;
    const prev = p > 0 ? items[p - 1]! : -1;
    if (p === 0 || prev < 0 || isUnchangedType(type[prev])) starts.push(p);
  }
  return { items: Int32Array.from(items), gaps, changeStarts: Int32Array.from(starts) };
}

export type ExpandDir = 'top' | 'bottom' | 'all';

// Reveal more lines of a gap. which: 'top' (first hidden lines, just after the
// change above), 'bottom' (last hidden lines, just before the change below) or 'all'.
export function expandGap(
  expanded: ExpandedMap,
  gap: Pick<Gap, 'key' | 'hideStart' | 'hideEnd'>,
  which: string,
  step = 20,
): ExpandedMap {
  const cur = expanded.get(gap.key) || { top: 0, bottom: 0, all: false };
  const next = { ...cur };
  const hidden = gap.hideEnd - gap.hideStart;
  if (which === 'all' || hidden <= step) next.all = true;
  else if (which === 'top') next.top += step;
  else if (which === 'bottom') next.bottom += step;
  else throw new Error(`Unknown expand direction: ${which}`);
  expanded.set(gap.key, next);
  return expanded;
}
