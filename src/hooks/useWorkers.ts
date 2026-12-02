// Worker plumbing: one lazily created diff worker and one extract worker.
// Both can be terminated at any time (Cancel); the next request starts a new one.
import { useCallback, useEffect, useRef } from 'react';
import type { DiffReply, DiffRequest, ErrorKind, ExtractReply } from '../lib/protocol';
import type { FileKind } from '../lib/decode';

export class WorkerError extends Error {
  readonly kind: ErrorKind;
  constructor(message: string, kind: ErrorKind) {
    super(message);
    this.name = 'WorkerError';
    this.kind = kind;
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type DiffAsk = DistributiveOmit<DiffRequest, 'id'>;
type ProgressReply = Extract<DiffReply, { type: 'progress' }>;
type FinalReply = Exclude<DiffReply, { type: 'progress' } | { type: 'error' }>;

interface Pending {
  resolve: (m: FinalReply) => void;
  reject: (e: Error) => void;
  onProgress?: ((m: ProgressReply) => void) | undefined;
}

let reqId = 0;

export function useDiffWorker() {
  const worker = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, Pending>());
  /** True while the live worker holds the last compare (needed for the patch). */
  const hasResult = useRef(false);

  const kill = useCallback((reason: ErrorKind = 'cancelled', message = 'Cancelled') => {
    worker.current?.terminate();
    worker.current = null;
    hasResult.current = false;
    for (const p of pending.current.values()) p.reject(new WorkerError(message, reason));
    pending.current.clear();
  }, []);

  const get = useCallback((): Worker => {
    if (worker.current) return worker.current;
    const w = new Worker(new URL('../workers/diff.worker.ts', import.meta.url), { type: 'module', name: 'diff' });
    w.onmessage = (e: MessageEvent<DiffReply>) => {
      const m = e.data;
      const p = pending.current.get(m.id);
      if (!p) return;
      if (m.type === 'progress') {
        p.onProgress?.(m);
        return;
      }
      pending.current.delete(m.id);
      if (m.type === 'error') p.reject(new WorkerError(m.message, m.kind));
      else p.resolve(m);
    };
    w.onerror = (e) => {
      e.preventDefault();
      kill('error', `The diff worker failed: ${e.message || 'unknown error'}`);
    };
    worker.current = w;
    return w;
  }, [kill]);

  const ask = useCallback(
    (msg: DiffAsk, onProgress?: (m: ProgressReply) => void): Promise<FinalReply> => {
      const id = ++reqId;
      return new Promise<FinalReply>((resolve, reject) => {
        pending.current.set(id, { resolve, reject, onProgress });
        get().postMessage({ ...msg, id } as DiffRequest);
      });
    },
    [get],
  );

  /** The live worker holds this compare: a patch can be built from it. */
  const markResult = useCallback(() => {
    hasResult.current = true;
  }, []);
  const holdsResult = useCallback(() => hasResult.current, []);

  useEffect(() => () => kill(), [kill]);

  return { ask, kill, markResult, holdsResult };
}

type ExtractDone = Extract<ExtractReply, { type: 'done' }>;

export function useExtractWorker() {
  const worker = useRef<Worker | null>(null);
  const rejecters = useRef(new Set<(e: Error) => void>());

  const kill = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    for (const r of rejecters.current) r(new DOMException('Cancelled', 'AbortError'));
    rejecters.current.clear();
  }, []);

  const run = useCallback(
    (file: Blob, kind: FileKind, onProgress?: (stage: string) => void): Promise<ExtractDone> => {
      if (!worker.current) {
        worker.current = new Worker(new URL('../workers/extract.worker.ts', import.meta.url), { type: 'module', name: 'extract' });
      }
      const w = worker.current;
      const id = ++reqId;
      return new Promise<ExtractDone>((resolve, reject0) => {
        const reject = (e: Error) => {
          rejecters.current.delete(reject);
          w.removeEventListener('message', onMsg);
          reject0(e);
        };
        rejecters.current.add(reject);
        const onMsg = (e: MessageEvent<ExtractReply>) => {
          const m = e.data;
          if (m.id !== id) return;
          if (m.type === 'progress') {
            onProgress?.(m.stage);
            return;
          }
          if (m.type === 'error') {
            reject(new Error(m.message));
            return;
          }
          rejecters.current.delete(reject);
          w.removeEventListener('message', onMsg);
          resolve(m);
        };
        w.addEventListener('message', onMsg);
        w.onerror = (e) => {
          e.preventDefault();
          reject(new Error(e.message || 'File reader failed'));
        };
        w.postMessage({ id, file, kind });
      });
    },
    [],
  );

  useEffect(() => () => kill(), [kill]);

  return { run, kill };
}
