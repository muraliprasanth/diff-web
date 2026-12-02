import { test, expect } from 'vitest';
import {
  buildBaseRows, interleaveIgnored, rowStats, buildUnified, buildDisplay, expandGap,
  OP_EQUAL, OP_DEL, OP_ADD, ROW_EQUAL, ROW_CHANGE, ROW_DEL, ROW_ADD, ROW_IGN_LEFT, ROW_IGN_RIGHT, ROW_IGN_BOTH,
} from '../src/lib/rows';
import type { ExpandedMap, Rows } from '../src/lib/rows';

const seq = (n: number) => Int32Array.from({ length: n }, (_, i) => i);
const triples = (r: Rows) => Array.from(r.type, (t, i) => [t, r.left[i], r.right[i]]);

test('changed pairs, then extra deletions / additions', () => {
  const ops = [{ t: OP_EQUAL, n: 1 }, { t: OP_DEL, n: 3 }, { t: OP_ADD, n: 1 }, { t: OP_EQUAL, n: 1 }] as const;
  const rows = buildBaseRows(ops, seq(5), seq(3));
  expect(triples(rows)).toEqual([
    [ROW_EQUAL, 0, 0], [ROW_CHANGE, 1, 1], [ROW_DEL, 2, -1], [ROW_DEL, 3, -1], [ROW_EQUAL, 4, 2],
  ]);
  const rows2 = buildBaseRows([{ t: OP_ADD, n: 2 }, { t: OP_DEL, n: 1 }], seq(1), seq(2));
  expect(triples(rows2)).toEqual([[ROW_CHANGE, 0, 0], [ROW_ADD, -1, 1]]);
});

test('order arrays map compared positions back to original line numbers', () => {
  const rows = buildBaseRows([{ t: OP_EQUAL, n: 2 }], Int32Array.from([5, 9]), Int32Array.from([0, 3]));
  expect(triples(rows)).toEqual([[ROW_EQUAL, 5, 0], [ROW_EQUAL, 9, 3]]);
});

test('ignored lines are put back in place; both-side blanks share a row', () => {
  // left: a, (blank), b    right: a, (blank), (blank), b
  const base = buildBaseRows([{ t: OP_EQUAL, n: 2 }], Int32Array.from([0, 2]), Int32Array.from([0, 3]));
  const rows = interleaveIgnored(base, Uint8Array.from([0, 1, 0]), Uint8Array.from([0, 1, 1, 0]));
  expect(triples(rows)).toEqual([
    [ROW_EQUAL, 0, 0], [ROW_IGN_BOTH, 1, 1], [ROW_IGN_RIGHT, -1, 2], [ROW_EQUAL, 2, 3],
  ]);
  const tail = interleaveIgnored(buildBaseRows([{ t: OP_EQUAL, n: 1 }], seq(1), seq(1)), Uint8Array.from([0, 1]), Uint8Array.from([0]));
  expect(triples(tail)).toEqual([[ROW_EQUAL, 0, 0], [ROW_IGN_LEFT, 1, -1]]);
});

test('stats and similarity', () => {
  const rows = buildBaseRows([{ t: OP_EQUAL, n: 3 }, { t: OP_DEL, n: 1 }, { t: OP_ADD, n: 2 }], seq(4), seq(5));
  const s = rowStats(rows, 4, 5);
  expect({ ...s, similarity: Math.round(s.similarity) }).toEqual({
    equal: 3, changed: 1, deleted: 0, added: 1, ignoredLeft: 0, ignoredRight: 0, similarity: 67,
  });
  expect(rowStats(buildBaseRows([], seq(0), seq(0)), 0, 0).similarity).toBe(100);
});

test('unified: removed lines first, then added, with partners for highlighting', () => {
  const rows = buildBaseRows([{ t: OP_DEL, n: 2 }, { t: OP_ADD, n: 1 }, { t: OP_EQUAL, n: 1 }], seq(3), seq(2));
  const u = buildUnified(rows);
  expect(triples(u)).toEqual([[ROW_DEL, 0, 0], [ROW_DEL, 1, -1], [ROW_ADD, 0, 0], [ROW_EQUAL, 2, 1]]);
});

function fakeEntries(types: number[]): Rows {
  return { type: Uint8Array.from(types), left: seq(types.length), right: seq(types.length), length: types.length };
}

test('collapse unchanged regions with N lines of context', () => {
  const types = [...Array<number>(10).fill(ROW_EQUAL), ROW_CHANGE, ...Array<number>(10).fill(ROW_EQUAL)];
  const d = buildDisplay(fakeEntries(types), { collapse: true, context: 3 });
  // gap(0..7) + 7,8,9 + change 10 + 11,12,13 + gap(14..21)
  expect(Array.from(d.items)).toEqual([-1, 7, 8, 9, 10, 11, 12, 13, -2]);
  expect(d.gaps.map((g) => [g.hideStart, g.hideEnd])).toEqual([[0, 7], [14, 21]]);
  expect(Array.from(d.changeStarts)).toEqual([4]);
  const all = buildDisplay(fakeEntries(types), { collapse: false });
  expect(all.items.length).toBe(21);
});

test('context 0 and a single hidden line is never collapsed', () => {
  const types = [ROW_CHANGE, ROW_EQUAL, ROW_EQUAL, ROW_EQUAL, ROW_CHANGE];
  const d0 = buildDisplay(fakeEntries(types), { context: 0 });
  expect(Array.from(d0.items)).toEqual([0, -1, 4]);
  const d1 = buildDisplay(fakeEntries(types), { context: 1 });
  expect(Array.from(d1.items), 'only one line would hide: show it').toEqual([0, 1, 2, 3, 4]);
  expect(Array.from(d1.changeStarts)).toEqual([0, 4]);
});

test('expand controls reveal lines from the top, the bottom, or all', () => {
  const types = [ROW_CHANGE, ...Array<number>(100).fill(ROW_EQUAL), ROW_ADD];
  const entries = fakeEntries(types);
  const expanded: ExpandedMap = new Map();
  let d = buildDisplay(entries, { context: 3, expanded });
  expect(d.gaps[0]!.hideEnd - d.gaps[0]!.hideStart).toBe(94);
  expandGap(expanded, d.gaps[0]!, 'top');
  d = buildDisplay(entries, { context: 3, expanded });
  expect(d.gaps[0]!.hideStart).toBe(24);
  expandGap(expanded, d.gaps[0]!, 'bottom');
  d = buildDisplay(entries, { context: 3, expanded });
  expect([d.gaps[0]!.hideStart, d.gaps[0]!.hideEnd]).toEqual([24, 78]);
  expandGap(expanded, d.gaps[0]!, 'all');
  d = buildDisplay(entries, { context: 3, expanded });
  expect(d.gaps.length).toBe(0);
  expect(d.items.length).toBe(102);
  expect(() => expandGap(new Map(), { key: 0, hideStart: 0, hideEnd: 50 }, 'sideways')).toThrow();
});

test('ignored rows count as unchanged for collapsing', () => {
  const types = [ROW_DEL, ROW_IGN_LEFT, ROW_IGN_RIGHT, ROW_IGN_BOTH, ROW_EQUAL, ROW_EQUAL, ROW_ADD];
  const d = buildDisplay(fakeEntries(types), { context: 1 });
  expect(Array.from(d.items)).toEqual([0, 1, -1, 5, 6]);
});
