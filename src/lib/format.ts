// Small display helpers. Pure (no DOM).
import type { EolCounts } from './normalize';

export const fmt = new Intl.NumberFormat('en-US');

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function countLines(text: string): number {
  if (!text) return 0;
  let n = 0;
  let i = -1;
  while ((i = text.indexOf('\n', i + 1)) !== -1) n++;
  return text.endsWith('\n') ? n : n + 1;
}

export function fmtMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function eolName(eol: EolCounts): string {
  const kinds: string[] = [];
  if (eol.crlf) kinds.push('CRLF');
  if (eol.lf) kinds.push('LF');
  if (eol.cr) kinds.push('CR');
  return kinds.length ? kinds.join('+') : 'none';
}

export function similarityLabel(similarity: number): string {
  return `${similarity.toFixed(similarity === 100 || similarity === 0 ? 0 : 2)}%`;
}

export function plural(n: number, word: string): string {
  return `${fmt.format(n)} ${word}${n === 1 ? '' : 's'}`;
}

export function counterText(blocks: number, idx: number): string {
  if (blocks === 0) return 'No changes';
  if (idx < 0) return `${plural(blocks, 'change block')}`;
  return `Change ${fmt.format(idx + 1)} of ${fmt.format(blocks)}`;
}

export function clampContext(value: string | number): number {
  return Math.max(0, Math.min(999, Number(value) || 0));
}

export function patchFileName(leftName: string): string {
  return `${(leftName || 'diff').replace(/\.[^.]+$/, '')}.patch`;
}

/** Number of comparison options switched away from their plain state (line endings is on by default and not counted). */
export function countActiveOptions(o: {
  [K in keyof import('./normalize').CompareOptions]: import('./normalize').CompareOptions[K];
}): number {
  let n = 0;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'ignoreLineEndings' || k === 'ignoreRegex') continue;
    if (v === true) n++;
  }
  if (o.ignoreRegex.trim()) n++;
  return n;
}
