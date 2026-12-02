// Normalization: turn one side's text into display lines plus comparison keys.
// The diff compares keys; the UI shows the original line text.
// Pure functions, no DOM: used by the worker and by the tests.

import { canonicalJsonLines } from './json-canon';

export interface CompareOptions {
  ignoreCase: boolean;
  ignoreAllWhitespace: boolean;
  trimWhitespace: boolean;
  collapseWhitespace: boolean;
  ignoreBlankLines: boolean;
  ignoreLineEndings: boolean;
  sortLines: boolean;
  uniqueLines: boolean;
  jsonMode: boolean;
  ignoreRegex: string;
  unicodeNfc: boolean;
  smartQuotes: boolean;
}

export const DEFAULT_OPTIONS: Readonly<CompareOptions> = Object.freeze({
  ignoreCase: false,
  ignoreAllWhitespace: false,
  trimWhitespace: false,
  collapseWhitespace: false,
  ignoreBlankLines: false,
  ignoreLineEndings: true,
  sortLines: false,
  uniqueLines: false,
  jsonMode: false,
  ignoreRegex: '',
  unicodeNfc: false,
  smartQuotes: false,
});

/** The boolean options, in the order the UI lists them. */
export type BoolOption = Exclude<keyof CompareOptions, 'ignoreRegex'>;

// Why a line was left out of the comparison.
export const IGNORED_NONE = 0;
export const IGNORED_BLANK = 1;
export const IGNORED_REGEX = 2;
export const IGNORED_DUPLICATE = 3;

export function withDefaults(options?: Partial<CompareOptions> | null): CompareOptions {
  return { ...DEFAULT_OPTIONS, ...(options || {}) };
}

export type RegexResult = { regex: RegExp | null; error?: undefined } | { error: string; regex?: undefined };

// Accepts "pattern" or "/pattern/flags". Returns { regex } or { error }.
// g and y are dropped: they make RegExp.test stateful.
export function parseIgnoreRegex(input: string | null | undefined): RegexResult {
  const src = (input || '').trim();
  if (!src) return { regex: null };
  let pattern = src;
  let flags = '';
  const m = /^\/(.*)\/([a-z]*)$/s.exec(src);
  if (m) {
    pattern = m[1] ?? '';
    flags = (m[2] ?? '').replace(/[gy]/g, '');
    const bad = flags.replace(/[imsu]/g, '');
    if (bad) return { error: `Unknown regex flag "${bad[0]}" (allowed: i, m, s, u)` };
  }
  if (!pattern) return { error: 'Regex is empty' };
  try {
    const regex = new RegExp(pattern, flags);
    if (regex.test('')) return { error: 'Regex matches empty text, so it would hide every line' };
    return { regex };
  } catch (e) {
    return { error: `Invalid regex: ${(e as Error).message}` };
  }
}

export interface EolCounts {
  crlf: number;
  lf: number;
  cr: number;
}

export interface SplitResult {
  lines: string[];
  cr: Uint8Array;
  finalNewline: boolean;
  eol: EolCounts;
  crOnly?: boolean;
}

// Split text into lines. Line terminators are removed; a trailing "\r" is
// reported in `cr` so CRLF vs LF can count (or not) as a difference.
export function splitLines(text: string): SplitResult {
  if (text === '') return { lines: [], cr: new Uint8Array(0), finalNewline: true, eol: { crlf: 0, lf: 0, cr: 0 } };
  let lines = text.split('\n');
  let finalNewline = false;
  if (lines[lines.length - 1] === '') {
    lines.pop();
    finalNewline = true;
  }
  const eol: EolCounts = { crlf: 0, lf: 0, cr: 0 };
  // Old Mac style (CR only): no LF at all but CR present.
  if (lines.length === 1 && !finalNewline && lines[0]!.includes('\r')) {
    const only = lines[0]!;
    lines = only.split('\r');
    finalNewline = lines[lines.length - 1] === '';
    if (finalNewline) lines.pop();
    eol.cr = lines.length - (finalNewline ? 0 : 1);
    return { lines, cr: new Uint8Array(lines.length), finalNewline, eol, crOnly: true };
  }
  const cr = new Uint8Array(lines.length);
  const last = lines.length - 1;
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i]!;
    if (s.length && s.charCodeAt(s.length - 1) === 13) {
      lines[i] = s.slice(0, -1);
      cr[i] = 1;
      if (i < last || finalNewline) eol.crlf++;
    } else if (i < last || finalNewline) {
      eol.lf++;
    }
  }
  return { lines, cr, finalNewline, eol };
}

const SINGLE_QUOTES = /[‘’‚‛]/g;
const DOUBLE_QUOTES = /[“”„‟]/g;
const WS = /\s+/g;

// Build the per-line key function for a set of options.
export function makeKeyFn(options?: Partial<CompareOptions> | null): (line: string) => string {
  const o = withDefaults(options);
  return function keyOf(line: string): string {
    let s = line;
    if (o.unicodeNfc) s = s.normalize('NFC');
    if (o.smartQuotes) s = s.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"');
    if (o.ignoreAllWhitespace) {
      s = s.replace(WS, '');
    } else {
      if (o.trimWhitespace) s = s.trim();
      if (o.collapseWhitespace) s = s.replace(WS, ' ');
    }
    if (o.ignoreCase) s = s.toLowerCase();
    return s;
  };
}

function isBlankKey(key: string): boolean {
  return key.trim() === '';
}

export interface NormalizedSide {
  /** Text shown for each line (original, or canonical JSON). */
  display: string[];
  /** 1 if the line ended with CR (CRLF). */
  cr: Uint8Array;
  /** IGNORED_* reason per line. */
  ignored: Uint8Array;
  /** Indexes of compared lines, in compared order. */
  order: Int32Array;
  /** Comparison key for each entry of `order`. */
  keys: string[];
  finalNewline: boolean;
  eol: EolCounts;
  reordered: boolean;
  lineCount: number;
}

export type ProgressFn = (done: number, total: number) => void;

// Normalize one side.
export function normalizeSide(text: string, options?: Partial<CompareOptions> | null, onProgress?: ProgressFn): NormalizedSide {
  const o = withDefaults(options);
  let split: SplitResult;
  if (o.jsonMode) {
    const lines = canonicalJsonLines(text);
    split = { lines, cr: new Uint8Array(lines.length), finalNewline: true, eol: splitLines(text).eol };
  } else {
    split = splitLines(text);
  }
  const { lines, cr, finalNewline, eol } = split;
  const n = lines.length;
  const keyOf = makeKeyFn(o);
  let regex: RegExp | null = null;
  if (o.ignoreRegex) {
    const r = parseIgnoreRegex(o.ignoreRegex);
    if (r.error !== undefined) throw new Error(r.error);
    regex = r.regex;
  }
  const strictEol = !o.ignoreLineEndings && !o.jsonMode;
  const ignored = new Uint8Array(n);
  const keyOfLine = new Array<string>(n);
  const step = 50000;
  for (let i = 0; i < n; i++) {
    if (onProgress && i % step === step - 1) onProgress(i + 1, n);
    const line = lines[i]!;
    let key = keyOf(line);
    if (o.ignoreBlankLines && isBlankKey(key)) {
      ignored[i] = IGNORED_BLANK;
      continue;
    }
    if (regex !== null && regex.test(line)) {
      ignored[i] = IGNORED_REGEX;
      continue;
    }
    if (strictEol) {
      if (cr[i]) key += '\r';
      if (i === n - 1 && !finalNewline) key += '\u0000';
    }
    keyOfLine[i] = key;
  }
  let order: number[] = [];
  for (let i = 0; i < n; i++) if (ignored[i] === IGNORED_NONE) order.push(i);
  if (o.uniqueLines) {
    const seen = new Set<string>();
    const kept: number[] = [];
    for (const i of order) {
      const k = keyOfLine[i]!;
      if (seen.has(k)) {
        ignored[i] = IGNORED_DUPLICATE;
        continue;
      }
      seen.add(k);
      kept.push(i);
    }
    order = kept;
  }
  if (o.sortLines) {
    order.sort((a, b) => {
      const ka = keyOfLine[a]!;
      const kb = keyOfLine[b]!;
      return ka < kb ? -1 : ka > kb ? 1 : a - b;
    });
  }
  const keys = new Array<string>(order.length);
  for (let k = 0; k < order.length; k++) keys[k] = keyOfLine[order[k]!]!;
  if (onProgress) onProgress(n, n);
  return {
    display: lines,
    cr,
    ignored,
    order: Int32Array.from(order),
    keys,
    finalNewline,
    eol,
    reordered: !!o.sortLines,
    lineCount: n,
  };
}

// Text of the compared lines in compared order (used for the patch).
export function comparedText(side: NormalizedSide, options?: Partial<CompareOptions> | null): string {
  const o = withDefaults(options);
  const keepCr = !o.ignoreLineEndings && !o.jsonMode;
  const parts = new Array<string>(side.order.length);
  for (let k = 0; k < side.order.length; k++) {
    const i = side.order[k]!;
    parts[k] = side.display[i]! + (keepCr && side.cr[i] ? '\r' : '');
  }
  let text = parts.join('\n');
  if (parts.length) {
    const lastIdx = side.order[side.order.length - 1]!;
    const lastIsFileEnd = lastIdx === side.lineCount - 1 && !side.reordered;
    const dropNewline = !side.finalNewline && lastIsFileEnd && !o.ignoreLineEndings;
    if (!dropNewline) text += '\n';
  }
  return text;
}
