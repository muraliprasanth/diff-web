import { test, expect } from 'vitest';
import { canonicalJsonLines, parseJson, JsonSyntaxError } from '../src/lib/json-canon';

const canon = (t: string) => canonicalJsonLines(t).join('\n');

function thrown(fn: () => unknown): JsonSyntaxError {
  try {
    fn();
  } catch (e) {
    if (e instanceof JsonSyntaxError) return e;
    throw e;
  }
  throw new Error('should throw');
}

test('key order and formatting do not matter', () => {
  const a = '{"name":"x","id":1,"tags":["b","a"],"nested":{"z":1,"y":{"k":2,"j":3}}}';
  const b = `{
      "nested": { "y": { "j": 3, "k": 2 }, "z": 1 },
      "tags": ["b", "a"],
      "id": 1, "name": "x"
  }`;
  expect(canon(a)).toBe(canon(b));
});

test('recursive key sort inside arrays of objects; array order is kept', () => {
  expect(canon('[{"b":1,"a":2},{"d":3,"c":4}]')).toBe([
    '[', '  {', '    "a": 2,', '    "b": 1', '  },', '  {', '    "c": 4,', '    "d": 3', '  }', ']',
  ].join('\n'));
});

test('2-space pretty print, empty containers, scalars', () => {
  expect(canon('{"a":{},"b":[],"c":"s","d":-1.5e3,"e":false}'))
    .toBe('{\n  "a": {},\n  "b": [],\n  "c": "s",\n  "d": -1.5e3,\n  "e": false\n}');
  expect(canon(' 42 ')).toBe('42');
  expect(canon('"\\u0041"')).toBe('"A"');
});

test('number literals are kept exactly (no float rounding)', () => {
  expect(canon('{"big":12345678901234567890}')).toBe('{\n  "big": 12345678901234567890\n}');
  expect(canon('[12345678901234567890]')).not.toBe(canon('[12345678901234567891]'));
});

test('duplicate keys are all kept', () => {
  expect(canon('{"a":1,"a":2}')).toBe('{\n  "a": 1,\n  "a": 2\n}');
});

test('invalid JSON reports line and column', () => {
  const e = thrown(() => parseJson('{\n  "a": 1,\n  "b": x\n}'));
  expect(e).toBeInstanceOf(JsonSyntaxError);
  expect(e.line).toBe(3);
  expect(e.column).toBe(8);
  expect(e.message).toMatch(/line 3, column 8/);
  const e2 = thrown(() => parseJson('{"a":1,}'));
  expect([e2.line, e2.column]).toEqual([1, 8]);
  expect(() => parseJson('[1 2]')).toThrow(/Expected ',' or ']'/);
  expect(() => parseJson('')).toThrow(/Empty input/);
  expect(() => parseJson('{"a":1} x')).toThrow(/after the JSON value/);
  expect(() => parseJson('"abc')).toThrow(/Unterminated string/);
  expect(() => parseJson('01')).toThrow(/after the JSON value/);
});

test('BOM is allowed; deep nesting is handled', () => {
  expect(canon('﻿{"a":1}')).toBe('{\n  "a": 1\n}');
  const deep = '['.repeat(2000) + ']'.repeat(2000);
  expect(canonicalJsonLines(deep).length).toBe(4000 - 1);
});
