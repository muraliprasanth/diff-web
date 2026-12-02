// Messages between the page and the workers, plus error mapping. Pure.
import { DiffTooComplexError } from './engine';
import type { Limits, SideInfo, Stage, Timings } from './engine';
import { JsonSyntaxError } from './json-canon';
import type { CompareOptions } from './normalize';
import type { Rows, RowStats } from './rows';
import type { FileKind } from './decode';

export type DiffRequest =
  | { type: 'compare'; id: number; left: string; right: string; options: CompareOptions; limits: Limits }
  | { type: 'patch'; id: number; leftName: string; rightName: string; context: number };

export type ErrorKind = 'too-complex' | 'json' | 'memory' | 'error' | 'cancelled';

export interface ErrorPayload {
  kind: ErrorKind;
  message: string;
  side?: string;
  line?: number;
  column?: number;
}

export interface CompareReply {
  type: 'result';
  id: number;
  rows: Rows;
  stats: RowStats;
  left: SideInfo;
  right: SideInfo;
  timings: Timings;
}

export type DiffReply =
  | { type: 'progress'; id: number; stage: Stage; done: number; total: number }
  | CompareReply
  | { type: 'patch'; id: number; patch: string }
  | ({ type: 'error'; id: number } & ErrorPayload);

export interface ExtractRequest {
  id: number;
  file: Blob;
  kind: FileKind;
}

export type ExtractReply =
  | { type: 'progress'; id: number; stage: 'read' | 'docx' }
  | { type: 'done'; id: number; text: string; encoding: string; binary: boolean; warnings?: number }
  | { type: 'error'; id: number; message: string };

export function errorPayload(err: unknown, side: string): ErrorPayload {
  if (err instanceof DiffTooComplexError) return { kind: 'too-complex', message: err.message };
  if (err instanceof JsonSyntaxError) {
    return { kind: 'json', message: `${side}: invalid JSON. ${err.message}.`, side, line: err.line, column: err.column };
  }
  const message = err instanceof Error ? err.message : String(err);
  const prefix = side ? `${side}: ` : '';
  if (err instanceof RangeError) {
    return { kind: 'memory', message: `${prefix}input too large or too deeply nested for this browser (${message}).` };
  }
  return { kind: 'error', message: `${prefix}${message}` };
}

/** Progress messages for normalization are throttled to one per `minGapMs`. */
export function makeThrottle(minGapMs: number, clock: () => number = Date.now) {
  let lastSent = 0;
  return (stage: Stage, done: number, total: number): boolean => {
    const t = clock();
    if (stage === 'normalize-left' || stage === 'normalize-right') {
      if (done < total && t - lastSent < minGapMs) return false;
    }
    lastSent = t;
    return true;
  };
}
