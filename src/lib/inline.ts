// Word / character highlighting inside a changed line pair.
import { diffWordsWithSpace, diffChars } from 'diff';

export const INLINE_MAX_CHARS = 20000; // per pair; longer lines are shown without inner highlights
const INLINE_TIMEOUT_MS = 40;

export type InlineMode = 'words' | 'chars' | 'off';
/** [text, changed] */
export type Segment = [string, boolean];
export interface InlineResult {
  left: Segment[];
  right: Segment[];
}

// Returns { left, right } or null when highlighting is off, too costly, or the lines share nothing.
export function inlineDiff(a: string, b: string, mode: string, ignoreCase = false): InlineResult | null {
  if (mode !== 'words' && mode !== 'chars') return null;
  if (a.length + b.length > INLINE_MAX_CHARS) return null;
  const parts = mode === 'chars'
    ? diffChars(a, b, { ignoreCase, timeout: INLINE_TIMEOUT_MS })
    : diffWordsWithSpace(a, b, { ignoreCase, timeout: INLINE_TIMEOUT_MS });
  if (!parts) return null;
  const left: Segment[] = [];
  const right: Segment[] = [];
  let common = 0;
  for (const p of parts) {
    if (p.added) right.push([p.value, true]);
    else if (p.removed) left.push([p.value, true]);
    else {
      common += p.value.length;
      // With ignoreCase the "equal" value is taken from one side; slice the
      // real text from each side so case differences still show the true text.
      left.push([p.value, false]);
      right.push([p.value, false]);
    }
  }
  if (common === 0) return null;
  if (ignoreCase) {
    fixText(left, a);
    fixText(right, b);
  }
  return { left, right };
}

// Re-take segment text from the original string by length.
function fixText(segs: Segment[], s: string): void {
  let pos = 0;
  for (const seg of segs) {
    const len = seg[0].length;
    seg[0] = s.slice(pos, pos + len);
    pos += len;
  }
}
