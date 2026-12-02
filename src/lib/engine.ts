// Compare pipeline: normalize both sides, line diff with jsdiff, build rows.
// Pure (no DOM); runs inside the diff worker and under vitest.

import { diffArrays, createTwoFilesPatch } from 'diff';
import type { CreatePatchOptionsAbortable } from 'diff';
import { normalizeSide, comparedText, makeKeyFn, withDefaults } from './normalize';
import type { CompareOptions, EolCounts, NormalizedSide } from './normalize';
import { OP_EQUAL, OP_DEL, OP_ADD, buildBaseRows, interleaveIgnored, rowStats } from './rows';
import type { Op, OpType, Rows, RowStats } from './rows';

export interface Limits {
  timeoutMs: number;
  maxEditLength: number;
}

export const DEFAULT_LIMITS: Readonly<Limits> = Object.freeze({ timeoutMs: 20000, maxEditLength: 100000 });

export type TooComplexReason = 'timeout' | 'edits';

export class DiffTooComplexError extends Error {
  readonly reason: TooComplexReason;

  constructor(reason: TooComplexReason, limits: Limits) {
    const why = reason === 'timeout'
      ? `the diff did not finish within ${Math.round(limits.timeoutMs / 1000)} s`
      : `the files differ in more than ${limits.maxEditLength.toLocaleString('en-US')} line edits`;
    super(`Gave up: ${why}. Try "Sort lines", ignoring whitespace or case, a regex to skip noisy lines, or comparing smaller parts.`);
    this.name = 'DiffTooComplexError';
    this.reason = reason;
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// Map string keys to small integers so the diff compares numbers.
export function internKeys(keysA: readonly string[], keysB: readonly string[]): { a: Int32Array; b: Int32Array } {
  const ids = new Map<string, number>();
  const map = (keys: readonly string[]): Int32Array => {
    const out = new Int32Array(keys.length);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      let id = ids.get(k);
      if (id === undefined) {
        id = ids.size;
        ids.set(k, id);
      }
      out[i] = id;
    }
    return out;
  };
  return { a: map(keysA), b: map(keysB) };
}

function pushOp(ops: Op[], t: OpType, n: number): void {
  if (n <= 0) return;
  const last = ops[ops.length - 1];
  if (last && last.t === t) last.n += n;
  else ops.push({ t, n });
}

// Line diff on integer sequences. Returns ops [{ t, n }].
export function diffSequences(a: Int32Array, b: Int32Array, limits: Partial<Limits> = DEFAULT_LIMITS): Op[] {
  const lim: Limits = { ...DEFAULT_LIMITS, ...limits };
  let pre = 0;
  const minLen = Math.min(a.length, b.length);
  while (pre < minLen && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < minLen - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const midA = Array.from(a.subarray(pre, a.length - suf));
  const midB = Array.from(b.subarray(pre, b.length - suf));
  const ops: Op[] = [];
  pushOp(ops, OP_EQUAL, pre);
  if (midA.length && midB.length) {
    const started = Date.now();
    const changes = diffArrays(midA, midB, { timeout: lim.timeoutMs, maxEditLength: lim.maxEditLength });
    if (!changes) {
      const timedOut = Date.now() - started >= lim.timeoutMs;
      throw new DiffTooComplexError(timedOut ? 'timeout' : 'edits', lim);
    }
    for (const c of changes) pushOp(ops, c.added ? OP_ADD : c.removed ? OP_DEL : OP_EQUAL, c.count);
  } else {
    pushOp(ops, OP_DEL, midA.length);
    pushOp(ops, OP_ADD, midB.length);
  }
  pushOp(ops, OP_EQUAL, suf);
  return ops;
}

/** What the UI needs about one side (no keys or order: those stay in the worker). */
export interface SideInfo {
  display: string[];
  cr: Uint8Array;
  ignored: Uint8Array;
  finalNewline: boolean;
  eol: EolCounts;
  lineCount: number;
  compared: number;
  reordered: boolean;
}

function sideInfo(s: NormalizedSide): SideInfo {
  return {
    display: s.display,
    cr: s.cr,
    ignored: s.ignored,
    finalNewline: s.finalNewline,
    eol: s.eol,
    lineCount: s.lineCount,
    compared: s.order.length,
    reordered: s.reordered,
  };
}

export type Stage = 'normalize-left' | 'normalize-right' | 'diff' | 'rows';
export type StageProgress = (stage: Stage, done: number, total: number) => void;

export interface Timings {
  normalizeMs: number;
  diffMs: number;
  rowsMs: number;
}

export interface CompareResult {
  rows: Rows;
  stats: RowStats;
  left: SideInfo;
  right: SideInfo;
  timings: Timings;
  sides: { A: NormalizedSide; B: NormalizedSide };
}

// Full compare. progress(stage, done, total) is optional.
export function compareTexts(
  leftText: string,
  rightText: string,
  options?: Partial<CompareOptions> | null,
  limits?: Partial<Limits>,
  progress?: StageProgress,
): CompareResult {
  const o = withDefaults(options);
  const t0 = now();
  const report: StageProgress = progress || (() => {});
  report('normalize-left', 0, 1);
  const A = normalizeSide(leftText, o, (d, t) => report('normalize-left', d, t));
  report('normalize-right', 0, 1);
  const B = normalizeSide(rightText, o, (d, t) => report('normalize-right', d, t));
  const t1 = now();
  report('diff', 0, 1);
  const { a, b } = internKeys(A.keys, B.keys);
  const ops = diffSequences(a, b, limits);
  const t2 = now();
  report('rows', 0, 1);
  let rows = buildBaseRows(ops, A.order, B.order);
  if (!o.sortLines) rows = interleaveIgnored(rows, A.ignored, B.ignored);
  const stats = rowStats(rows, A.order.length, B.order.length);
  const t3 = now();
  return {
    rows,
    stats,
    left: sideInfo(A),
    right: sideInfo(B),
    timings: { normalizeMs: t1 - t0, diffMs: t2 - t1, rowsMs: t3 - t2 },
    sides: { A, B },
  };
}

export interface PatchOptions {
  leftName?: string;
  rightName?: string;
  context?: number;
  limits?: Partial<Limits>;
}

// Unified patch of the compared text, via jsdiff createTwoFilesPatch. The
// comparator applies the same normalization as the main diff so the patch
// agrees with what the view shows.
export function makePatch(
  A: NormalizedSide,
  B: NormalizedSide,
  options?: Partial<CompareOptions> | null,
  { leftName = 'original', rightName = 'changed', context = 3, limits }: PatchOptions = {},
): string {
  const o = withDefaults(options);
  const lim: Limits = { ...DEFAULT_LIMITS, ...(limits || {}) };
  const keyOf = makeKeyFn(o);
  const strictEol = !o.ignoreLineEndings && !o.jsonMode;
  const cache = new Map<string, string>();
  const tokenKey = (tok: string): string => {
    let k = cache.get(tok);
    if (k !== undefined) return k;
    const hasNl = tok.endsWith('\n');
    let body = hasNl ? tok.slice(0, -1) : tok;
    let cr = false;
    if (body.endsWith('\r')) {
      cr = true;
      body = body.slice(0, -1);
    }
    k = keyOf(body) + (strictEol && cr ? '\r' : '') + (strictEol && !hasNl ? '\u0000' : '');
    cache.set(tok, k);
    return k;
  };
  const oldText = comparedText(A, o);
  const newText = comparedText(B, o);
  // jsdiff's types leave out `comparator`, but createTwoFilesPatch hands its
  // options to diffLines unchanged (diff 8.0.2, libesm/patch/create.js).
  const patchOptions = {
    context,
    comparator: (l: string, r: string) => l === r || tokenKey(l) === tokenKey(r),
    timeout: lim.timeoutMs,
    maxEditLength: lim.maxEditLength,
  } as CreatePatchOptionsAbortable;
  const patch = createTwoFilesPatch(leftName, rightName, oldText, newText, undefined, undefined, patchOptions);
  if (patch === undefined) throw new DiffTooComplexError('timeout', lim);
  return patch;
}
