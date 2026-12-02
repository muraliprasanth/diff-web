// Diff worker (module): normalization + line diff + row building off the main thread.
// The last compared sides stay here so the patch can be built without sending the text again.
import { compareTexts, makePatch } from '../lib/engine';
import type { Limits, Stage } from '../lib/engine';
import type { CompareOptions, NormalizedSide } from '../lib/normalize';
import { errorPayload, makeThrottle } from '../lib/protocol';
import type { DiffReply, DiffRequest } from '../lib/protocol';


// The worker scope, typed the same under the WebWorker and DOM libs (the tests import this file).
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<DiffRequest>) => void) | null;
};
let last: { A: NormalizedSide; B: NormalizedSide; options: CompareOptions; limits: Limits } | null = null;

function post(msg: DiffReply, transfer: Transferable[] = []): void {
  scope.postMessage(msg, transfer);
}

scope.onmessage = (e: MessageEvent<DiffRequest>) => {
  const m = e.data;
  if (m.type === 'compare') {
    last = null;
    const throttle = makeThrottle(80);
    let side = 'Left side';
    try {
      const report = (stage: Stage, done: number, total: number) => {
        side = stage === 'normalize-left' ? 'Left side' : stage === 'normalize-right' ? 'Right side' : '';
        if (throttle(stage, done, total)) post({ type: 'progress', id: m.id, stage, done, total });
      };
      const res = compareTexts(m.left, m.right, m.options, m.limits, report);
      last = { A: res.sides.A, B: res.sides.B, options: m.options, limits: m.limits };
      const { rows } = res;
      post(
        { type: 'result', id: m.id, rows, stats: res.stats, left: res.left, right: res.right, timings: res.timings },
        [rows.type.buffer, rows.left.buffer, rows.right.buffer],
      );
    } catch (err) {
      post({ type: 'error', id: m.id, ...errorPayload(err, side) });
    }
  } else if (m.type === 'patch') {
    try {
      if (!last) throw new Error('Nothing compared yet');
      const patch = makePatch(last.A, last.B, last.options, {
        leftName: m.leftName, rightName: m.rightName, context: m.context, limits: last.limits,
      });
      post({ type: 'patch', id: m.id, patch });
    } catch (err) {
      post({ type: 'error', id: m.id, ...errorPayload(err, '') });
    }
  }
};
