import { test, expect } from 'vitest';
import {
  DISPLAY_MAX_CHARS, ROW_H, blockEnd, computeLengths, itemAt, offsetOf, stepIndex, totalHeight, visibleWindow, visualLen, wrapOffsets,
} from '../src/lib/layout';
import { ROW_ADD, ROW_CHANGE, ROW_DEL, ROW_EQUAL, ROW_IGN_RIGHT } from '../src/lib/rows';
import type { Rows } from '../src/lib/rows';

test('visual length counts tabs as 4 cells and is capped', () => {
  expect(visualLen('abc')).toBe(3);
  expect(visualLen('\tab')).toBe(6);
  expect(visualLen('x'.repeat(DISPLAY_MAX_CHARS + 10))).toBe(DISPLAY_MAX_CHARS);
});

const rows: Rows = {
  type: Uint8Array.from([ROW_EQUAL, ROW_DEL, ROW_ADD, ROW_IGN_RIGHT]),
  left: Int32Array.from([0, 1, -1, -1]),
  right: Int32Array.from([0, -1, 1, 2]),
  length: 4,
};
const left = ['same', 'removed line'];
const right = ['same', 'added', 'ignored right line'];

test('lengths per item: split uses both sides, unified the shown side; gaps are 0', () => {
  const items = Int32Array.from([0, 1, -1, 2, 3]);
  const s = computeLengths('split', rows, items, left, right);
  expect(Array.from(s.lenL)).toEqual([4, 12, 0, 0, 0]);
  expect(Array.from(s.lenR)).toEqual([4, 0, 0, 5, 18]);
  expect(s.maxChars).toBe(18);
  const u = computeLengths('unified', rows, items, left, right);
  expect(Array.from(u.lenL)).toEqual([4, 12, 0, 5, 18]);
});

test('wrap offsets, item lookup and the visible window', () => {
  const lengths = { lenL: Int32Array.from([10, 25, 0]), lenR: Int32Array.from([0, 5, 41]), maxChars: 41 };
  const off = wrapOffsets(lengths, 10);
  expect(Array.from(off)).toEqual([0, 20, 80, 180]);
  expect(itemAt(off, 3, 0)).toBe(0);
  expect(itemAt(off, 3, 79)).toBe(1);
  expect(itemAt(off, 3, 80)).toBe(2);
  expect(itemAt(off, 3, 10000)).toBe(2);
  expect(itemAt(null, 100, 45)).toBe(2);
  expect(itemAt(null, 100, -5)).toBe(0);
  expect(offsetOf(null, 7)).toBe(7 * ROW_H);
  expect(totalHeight(off, 3)).toBe(180);
  expect(visibleWindow(null, 1000, 2000, 400, 30)).toEqual({ first: 70, last: 150, padTop: 1400, padBottom: (1000 - 151) * ROW_H });
  expect(visibleWindow(null, 5, 0, 400, 30)).toEqual({ first: 0, last: 4, padTop: 0, padBottom: 0 });
  expect(visibleWindow(null, 0, 0, 400, 30).last).toBe(-1);
});

test('change blocks: end of a block, next / previous from the viewport', () => {
  const items = Int32Array.from([0, 1, 2, -1, 3]);
  const type = Uint8Array.from([ROW_EQUAL, ROW_CHANGE, ROW_ADD, ROW_DEL]);
  expect(blockEnd(items, type, 1)).toBe(2);
  expect(blockEnd(items, type, 4)).toBe(4);
  const starts = Int32Array.from([10, 50, 90]);
  const y = (p: number) => p * ROW_H;
  // nothing current: next = first change at or below the top; previous = last above it
  expect(stepIndex(starts, -1, 0, 400, 1, y)).toBe(0);
  expect(stepIndex(starts, -1, 30 * ROW_H, 400, 1, y)).toBe(1);
  expect(stepIndex(starts, -1, 30 * ROW_H, 400, -1, y)).toBe(0);
  expect(stepIndex(starts, -1, 95 * ROW_H, 400, 1, y)).toBe(2);
  // current change on screen: step from it, clamped at both ends
  expect(stepIndex(starts, 50, 45 * ROW_H, 400, 1, y)).toBe(2);
  expect(stepIndex(starts, 50, 45 * ROW_H, 400, -1, y)).toBe(0);
  expect(stepIndex(starts, 90, 85 * ROW_H, 400, 1, y)).toBe(2);
  expect(stepIndex(new Int32Array(0), -1, 0, 400, 1, y)).toBe(-1);
});
