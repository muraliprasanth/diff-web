// Virtualization math for the diff view. Pure (no DOM) so it can be tested.
import { ROW_ADD, ROW_IGN_RIGHT, isUnchangedType } from './rows';
import type { Rows } from './rows';

export const ROW_H = 20; // px, keep in sync with --row-h in styles.css
export const DISPLAY_MAX_CHARS = 50000; // longer lines are cut in the view (not in the diff)

export type ViewMode = 'split' | 'unified';

/** Width of a line in character cells (tabs count as 4), capped at DISPLAY_MAX_CHARS. */
export function visualLen(s: string): number {
  let n = Math.min(s.length, DISPLAY_MAX_CHARS);
  if (s.indexOf('\t') !== -1) {
    let tabs = 0;
    for (let i = 0; i < n; i++) if (s.charCodeAt(i) === 9) tabs++;
    n += tabs * 3;
  }
  return n;
}

export interface Lengths {
  lenL: Int32Array;
  lenR: Int32Array;
  maxChars: number;
}

/** Per display item: visual length of the left / right text (unified uses lenL only). */
export function computeLengths(
  mode: ViewMode,
  entries: Rows,
  items: Int32Array,
  left: readonly string[],
  right: readonly string[],
): Lengths {
  const n = items.length;
  const lenL = new Int32Array(n);
  const lenR = new Int32Array(n);
  let maxL = 0;
  let maxR = 0;
  for (let p = 0; p < n; p++) {
    const i = items[p]!;
    if (i < 0) continue;
    const L = entries.left[i]!;
    const R = entries.right[i]!;
    if (mode === 'split') {
      if (L >= 0) lenL[p] = visualLen(left[L]!);
      if (R >= 0) lenR[p] = visualLen(right[R]!);
    } else {
      const t = entries.type[i];
      const s = t === ROW_ADD || t === ROW_IGN_RIGHT ? right[R]! : left[L]!;
      lenL[p] = visualLen(s);
    }
    if (lenL[p]! > maxL) maxL = lenL[p]!;
    if (lenR[p]! > maxR) maxR = lenR[p]!;
  }
  return { lenL, lenR, maxChars: Math.max(maxL, maxR) };
}

/** Row offsets when lines wrap at `cols` characters: offsets[p] is the top of item p. */
export function wrapOffsets(lengths: Lengths, cols: number, rowH = ROW_H): Float64Array {
  const n = lengths.lenL.length;
  const off = new Float64Array(n + 1);
  for (let p = 0; p < n; p++) {
    const lines = Math.max(1, Math.ceil(lengths.lenL[p]! / cols), Math.ceil(lengths.lenR[p]! / cols));
    off[p + 1] = off[p]! + lines * rowH;
  }
  return off;
}

export function offsetOf(offsets: Float64Array | null, p: number, rowH = ROW_H): number {
  return offsets ? offsets[p]! : p * rowH;
}

export function totalHeight(offsets: Float64Array | null, n: number, rowH = ROW_H): number {
  return offsets ? offsets[n]! : n * rowH;
}

/** The item at vertical position y (binary search when rows have different heights). */
export function itemAt(offsets: Float64Array | null, n: number, y: number, rowH = ROW_H): number {
  if (!offsets) return Math.min(n - 1, Math.max(0, Math.floor(y / rowH)));
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface Window {
  first: number;
  last: number;
  padTop: number;
  padBottom: number;
}

/** Items to put in the DOM for a viewport, with `over` extra items above and below. */
export function visibleWindow(offsets: Float64Array | null, n: number, top: number, vh: number, over: number, rowH = ROW_H): Window {
  if (n === 0) return { first: 0, last: -1, padTop: 0, padBottom: 0 };
  const first = Math.max(0, itemAt(offsets, n, top, rowH) - over);
  const last = Math.min(n - 1, itemAt(offsets, n, top + vh, rowH) + over);
  return {
    first,
    last,
    padTop: offsetOf(offsets, first, rowH),
    padBottom: Math.max(0, totalHeight(offsets, n, rowH) - offsetOf(offsets, last + 1, rowH)),
  };
}

/** Last item position of the change block that starts at p. */
export function blockEnd(items: Int32Array, type: Uint8Array, p: number): number {
  let e = p;
  while (e + 1 < items.length && items[e + 1]! >= 0 && !isUnchangedType(type[items[e + 1]!])) e++;
  return e;
}

export function sortedIndexOf(arr: Int32Array, v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] === v) return mid;
    if (arr[mid]! < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Next / previous change. If the current change is on screen, step from it;
 * otherwise go to the first change at or below the top of the view (next) or
 * the last change above it (previous). Returns an index into `starts`, or -1.
 */
export function stepIndex(
  starts: Int32Array,
  cur: number,
  top: number,
  vh: number,
  dir: 1 | -1,
  posY: (p: number) => number,
): number {
  if (!starts.length) return -1;
  const curIdx = cur >= 0 ? sortedIndexOf(starts, cur) : -1;
  const curY = curIdx >= 0 ? posY(cur) : -1;
  if (curIdx >= 0 && curY >= top - 1 && curY < top + vh) {
    return Math.max(0, Math.min(starts.length - 1, curIdx + dir));
  }
  if (dir > 0) {
    for (let k = 0; k < starts.length; k++) if (posY(starts[k]!) >= top - 1) return k;
    return starts.length - 1;
  }
  for (let k = starts.length - 1; k >= 0; k--) if (posY(starts[k]!) < top) return k;
  return 0;
}
