import { test, expect } from 'vitest';
import { compareTexts, makePatch, diffSequences, DiffTooComplexError } from '../src/lib/engine';
import type { CompareResult } from '../src/lib/engine';
import { ROW_EQUAL, ROW_CHANGE, ROW_DEL, ROW_ADD, ROW_IGN_BOTH, OP_EQUAL, OP_DEL, OP_ADD } from '../src/lib/rows';

const types = (r: CompareResult) => Array.from(r.rows.type);

function tooComplex(fn: () => unknown): DiffTooComplexError {
  try {
    fn();
  } catch (e) {
    if (e instanceof DiffTooComplexError) return e;
    throw e;
  }
  throw new Error('should throw');
}

test('simple line diff', () => {
  const r = compareTexts('a\nb\nc\n', 'a\nB\nc\nd\n', {});
  expect(types(r)).toEqual([ROW_EQUAL, ROW_CHANGE, ROW_EQUAL, ROW_ADD]);
  expect([r.stats.equal, r.stats.changed, r.stats.added, r.stats.deleted]).toEqual([2, 1, 1, 0]);
});

test('identical inputs', () => {
  const r = compareTexts('x\ny', 'x\ny', {});
  expect(r.stats.similarity).toBe(100);
  expect(types(r).every((t) => t === ROW_EQUAL)).toBe(true);
});

test('one side empty', () => {
  const r = compareTexts('', 'a\nb\n', {});
  expect(types(r)).toEqual([ROW_ADD, ROW_ADD]);
  const r2 = compareTexts('a\n', '', {});
  expect(types(r2)).toEqual([ROW_DEL]);
});

test('ignore case and whitespace end-to-end', () => {
  expect(types(compareTexts('Hello  World\n', 'hello world\n', { ignoreCase: true, collapseWhitespace: true }))).toEqual([ROW_EQUAL]);
  expect(types(compareTexts('Hello\n', 'hello\n', {}))).toEqual([ROW_CHANGE]);
});

test('CRLF vs LF end-to-end', () => {
  expect(compareTexts('a\r\nb\r\n', 'a\nb\n', { ignoreLineEndings: true }).stats.changed).toBe(0);
  expect(compareTexts('a\r\nb\r\n', 'a\nb\n', { ignoreLineEndings: false }).stats.changed).toBe(2);
  const r = compareTexts('a\r\n', 'a\n', {});
  expect(r.left.eol).toEqual({ crlf: 1, lf: 0, cr: 0 });
  expect(r.right.eol).toEqual({ crlf: 0, lf: 1, cr: 0 });
});

test('blank lines ignored but still shown in place', () => {
  const r = compareTexts('a\n\nb\n', 'a\nb\n\n', { ignoreBlankLines: true });
  expect(r.stats.changed + r.stats.added + r.stats.deleted).toBe(0);
  expect(r.stats.ignoredLeft).toBe(1);
  expect(r.stats.ignoredRight).toBe(1);
  expect(r.rows.length).toBe(4);
});

test('regex ignore end-to-end', () => {
  const r = compareTexts('x=1\n# built 2026-01-01\n', 'x=1\n# built 2026-12-01\n', { ignoreRegex: '^# built' });
  expect(r.stats.changed).toBe(0);
  expect(types(r)).toEqual([ROW_EQUAL, ROW_IGN_BOTH]);
});

test('sort + unique makes reordered lists equal', () => {
  const r = compareTexts('b\na\nc\na\n', 'c\nb\na\n', { sortLines: true, uniqueLines: true });
  expect(r.stats.equal).toBe(3);
  expect(r.stats.similarity).toBe(100);
  // line numbers are original positions
  expect(Array.from(r.rows.left)).toEqual([1, 0, 2]);
  expect(Array.from(r.rows.right)).toEqual([2, 1, 0]);
});

test('JSON mode: key order and formatting do not count; invalid JSON throws with position', () => {
  const r = compareTexts('{"b":1,"a":2}', '{\n  "a": 2,\n  "b": 1\n}\n', { jsonMode: true });
  expect(r.stats.similarity).toBe(100);
  const r2 = compareTexts('{"a":1}', '{"a":2}', { jsonMode: true });
  expect(r2.stats.changed).toBe(1);
  expect(() => compareTexts('{"a":}', '{}', { jsonMode: true })).toThrow(/line 1, column 6/);
});

test('diffSequences trims common prefix/suffix and merges ops', () => {
  const ops = diffSequences(Int32Array.from([1, 2, 3, 4]), Int32Array.from([1, 9, 3, 4]));
  expect(ops).toEqual([{ t: OP_EQUAL, n: 1 }, { t: OP_DEL, n: 1 }, { t: OP_ADD, n: 1 }, { t: OP_EQUAL, n: 2 }]);
});

test('maxEditLength gives a clear error instead of hanging', () => {
  const a = Int32Array.from({ length: 2000 }, (_, i) => i);
  const b = Int32Array.from({ length: 2000 }, (_, i) => 100000 + i);
  const e = tooComplex(() => diffSequences(a, b, { maxEditLength: 50, timeoutMs: 5000 }));
  expect(e.message).toMatch(/more than 50 line edits/);
});

test('timeout gives a clear error', () => {
  const n = 40000;
  const a = Int32Array.from({ length: n }, (_, i) => (i * 7) % 1000);
  const b = Int32Array.from({ length: n }, (_, i) => (i * 13) % 1000);
  expect(tooComplex(() => diffSequences(a, b, { timeoutMs: 50, maxEditLength: 1e9 })).reason).toBe('timeout');
});

test('patch: createTwoFilesPatch output, consistent with options', () => {
  const r = compareTexts('a\nb\nc\n', 'a\nB\nc\n', {});
  const p = makePatch(r.sides.A, r.sides.B, {}, { leftName: 'old.txt', rightName: 'new.txt', context: 1 });
  expect(p).toMatch(/^=+\n--- old\.txt\n\+\+\+ new\.txt\n@@ -1,3 \+1,3 @@\n a\n-b\n\+B\n c\n$/);
  const opts = { ignoreCase: true };
  const r2 = compareTexts('a\nb\n', 'A\nB\n', opts);
  const p2 = makePatch(r2.sides.A, r2.sides.B, opts, {});
  expect(p2, 'ignore case: no hunks').not.toMatch(/@@/);
  const opts3 = { collapseWhitespace: true };
  const r3 = compareTexts('a  b\nc\n', 'a b\nd\n', opts3);
  const p3 = makePatch(r3.sides.A, r3.sides.B, opts3, { context: 0 });
  expect(p3).toMatch(/-c\n\+d\n/);
  expect(p3).not.toMatch(/-a {2}b/);
});

test('patch marks a missing final newline', () => {
  const o = { ignoreLineEndings: false };
  const r = compareTexts('a\n', 'a', o);
  const p = makePatch(r.sides.A, r.sides.B, o, {});
  expect(p).toMatch(/\\ No newline at end of file/);
});

test('moderate input with scattered changes', () => {
  const lines = Array.from({ length: 20000 }, (_, i) => `line ${i} ${'x'.repeat(i % 40)}`);
  const changed = lines.slice();
  for (let k = 0; k < 50; k++) changed[k * 397] = `changed ${k}`;
  changed.splice(1234, 0, 'inserted');
  changed.splice(15000, 3);
  const r = compareTexts(lines.join('\n'), changed.join('\n'), {});
  expect(r.stats.changed).toBe(50);
  expect(r.stats.added).toBe(1);
  expect(r.stats.deleted).toBe(3);
});
