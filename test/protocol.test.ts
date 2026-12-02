import { test, expect } from 'vitest';
import { errorPayload, makeThrottle } from '../src/lib/protocol';
import { DiffTooComplexError, DEFAULT_LIMITS } from '../src/lib/engine';
import { parseJson } from '../src/lib/json-canon';

test('errors map to kinds and readable messages', () => {
  expect(errorPayload(new DiffTooComplexError('timeout', DEFAULT_LIMITS), '').kind).toBe('too-complex');
  let jsonErr: unknown;
  try {
    parseJson('{"a":}');
  } catch (e) {
    jsonErr = e;
  }
  expect(errorPayload(jsonErr, 'Left side')).toEqual({
    kind: 'json', message: 'Left side: invalid JSON. Unexpected "}" at line 1, column 6.', side: 'Left side', line: 1, column: 6,
  });
  expect(errorPayload(new RangeError('Invalid string length'), 'Right side')).toEqual({
    kind: 'memory', message: 'Right side: input too large or too deeply nested for this browser (Invalid string length).',
  });
  expect(errorPayload(new Error('boom'), '')).toEqual({ kind: 'error', message: 'boom' });
  expect(errorPayload('odd', 'Left side')).toEqual({ kind: 'error', message: 'Left side: odd' });
});

test('normalize progress is throttled, other stages always pass', () => {
  let now = 0;
  const pass = makeThrottle(80, () => now);
  expect(pass('normalize-left', 0, 10)).toBe(false);
  now = 100;
  expect(pass('normalize-left', 1, 10)).toBe(true);
  now = 120;
  expect(pass('normalize-left', 2, 10)).toBe(false);
  expect(pass('normalize-left', 10, 10)).toBe(true);
  expect(pass('diff', 0, 1)).toBe(true);
  expect(pass('rows', 0, 1)).toBe(true);
});
