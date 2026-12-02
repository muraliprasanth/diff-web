// The diff worker's message protocol, run in-process with a fake worker scope.
import { test, expect, beforeAll, vi } from 'vitest';
import type { DiffReply, DiffRequest } from '../src/lib/protocol';
import { DEFAULT_OPTIONS } from '../src/lib/normalize';

const posted: Array<{ msg: DiffReply; transfer: Transferable[] }> = [];
const scope = {
  postMessage: (msg: DiffReply, transfer: Transferable[] = []) => posted.push({ msg, transfer }),
  onmessage: null as null | ((e: { data: DiffRequest }) => void),
};

beforeAll(async () => {
  vi.stubGlobal('self', scope);
  await import('../src/workers/diff.worker');
});

function send(data: DiffRequest): DiffReply[] {
  posted.length = 0;
  scope.onmessage!({ data });
  return posted.map((p) => p.msg);
}

const limits = { timeoutMs: 5000, maxEditLength: 100000 };

test('compare replies with rows (transferred), stats and side info; progress first', () => {
  const replies = send({ type: 'compare', id: 1, left: 'a\nb\n', right: 'a\nc\n', options: { ...DEFAULT_OPTIONS }, limits });
  const last = replies[replies.length - 1]!;
  expect(replies.slice(0, -1).every((m) => m.type === 'progress' && m.id === 1)).toBe(true);
  expect(last.type).toBe('result');
  if (last.type !== 'result') return;
  expect(last.stats.changed).toBe(1);
  expect(last.left.display).toEqual(['a', 'b']);
  expect(posted[posted.length - 1]!.transfer.length).toBe(3);
});

test('patch uses the last compare; errors carry the side', () => {
  send({ type: 'compare', id: 2, left: 'x\n', right: 'y\n', options: { ...DEFAULT_OPTIONS }, limits });
  const [p] = send({ type: 'patch', id: 3, leftName: 'l.txt', rightName: 'r.txt', context: 3 });
  expect(p).toMatchObject({ type: 'patch', id: 3 });
  if (p?.type === 'patch') expect(p.patch).toMatch(/--- l\.txt\n\+\+\+ r\.txt\n@@ -1,1 \+1,1 @@\n-x\n\+y\n/);
  const bad = send({ type: 'compare', id: 4, left: '{}', right: '{"a":', options: { ...DEFAULT_OPTIONS, jsonMode: true }, limits });
  expect(bad[bad.length - 1]).toMatchObject({ type: 'error', id: 4, kind: 'json', side: 'Right side' });
  const none = send({ type: 'patch', id: 5, leftName: 'a', rightName: 'b', context: 3 });
  expect(none[0]).toMatchObject({ type: 'error', id: 5, message: 'Nothing compared yet' });
});
