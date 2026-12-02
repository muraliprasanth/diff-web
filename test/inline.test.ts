import { test, expect } from 'vitest';
import { inlineDiff, INLINE_MAX_CHARS } from '../src/lib/inline';
import type { Segment } from '../src/lib/inline';

const changed = (segs: Segment[]) => segs.filter((s) => s[1]).map((s) => s[0]);

test('word highlighting', () => {
  const r = inlineDiff('the quick brown fox', 'the quick red fox', 'words')!;
  expect(changed(r.left)).toEqual(['brown']);
  expect(changed(r.right)).toEqual(['red']);
  expect(r.left.map((s) => s[0]).join('')).toBe('the quick brown fox');
  expect(r.right.map((s) => s[0]).join('')).toBe('the quick red fox');
});

test('character highlighting', () => {
  const r = inlineDiff('color', 'colour', 'chars')!;
  expect(changed(r.left)).toEqual([]);
  expect(changed(r.right)).toEqual(['u']);
});

test('off, unrelated lines and huge lines give null', () => {
  expect(inlineDiff('a', 'b', 'off')).toBe(null);
  expect(inlineDiff('abc', 'xyz', 'chars')).toBe(null);
  expect(inlineDiff('x'.repeat(INLINE_MAX_CHARS), 'y', 'words')).toBe(null);
});

test("ignore case keeps each side's real text", () => {
  const r = inlineDiff('Hello World', 'hello there', 'words', true)!;
  expect(r.left.map((s) => s[0]).join('')).toBe('Hello World');
  expect(r.right.map((s) => s[0]).join('')).toBe('hello there');
  expect(changed(r.left)).toEqual(['World']);
});
