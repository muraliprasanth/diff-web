import { test, expect } from 'vitest';
import {
  clampContext, countActiveOptions, counterText, countLines, eolName, fmtMs, patchFileName, plural, similarityLabel, sizeLabel,
} from '../src/lib/format';
import { DEFAULT_OPTIONS } from '../src/lib/normalize';

test('sizes, line counts and durations', () => {
  expect(sizeLabel(512)).toBe('512 B');
  expect(sizeLabel(2048)).toBe('2.0 KB');
  expect(sizeLabel(10 * 1024 * 1024)).toBe('10.0 MB');
  expect(countLines('')).toBe(0);
  expect(countLines('a')).toBe(1);
  expect(countLines('a\nb\n')).toBe(2);
  expect(countLines('a\nb')).toBe(2);
  expect(countLines('\n')).toBe(1);
  expect(fmtMs(12.4)).toBe('12 ms');
  expect(fmtMs(1234)).toBe('1.23 s');
});

test('line ending names, similarity, counter, plural', () => {
  expect(eolName({ crlf: 2, lf: 0, cr: 0 })).toBe('CRLF');
  expect(eolName({ crlf: 1, lf: 3, cr: 0 })).toBe('CRLF+LF');
  expect(eolName({ crlf: 0, lf: 0, cr: 0 })).toBe('none');
  expect(similarityLabel(100)).toBe('100%');
  expect(similarityLabel(0)).toBe('0%');
  expect(similarityLabel(66.6666)).toBe('66.67%');
  expect(counterText(0, -1)).toBe('No changes');
  expect(counterText(1, -1)).toBe('1 change block');
  expect(counterText(1200, -1)).toBe('1,200 change blocks');
  expect(counterText(12, 2)).toBe('Change 3 of 12');
  expect(plural(1, 'line')).toBe('1 line');
});

test('context clamp, patch name, active option count', () => {
  expect(clampContext('5')).toBe(5);
  expect(clampContext('-3')).toBe(0);
  expect(clampContext('5000')).toBe(999);
  expect(clampContext('')).toBe(0);
  expect(clampContext('x')).toBe(0);
  expect(patchFileName('report.v2.txt')).toBe('report.v2.patch');
  expect(patchFileName('')).toBe('diff.patch');
  expect(countActiveOptions({ ...DEFAULT_OPTIONS })).toBe(0);
  expect(countActiveOptions({ ...DEFAULT_OPTIONS, ignoreLineEndings: false })).toBe(0);
  expect(countActiveOptions({ ...DEFAULT_OPTIONS, ignoreCase: true, jsonMode: true, ignoreRegex: ' ^# ' })).toBe(3);
  expect(countActiveOptions({ ...DEFAULT_OPTIONS, ignoreRegex: '   ' })).toBe(0);
});
