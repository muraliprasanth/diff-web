import { test, expect } from 'vitest';
import {
  splitLines, makeKeyFn, normalizeSide, parseIgnoreRegex, comparedText,
  IGNORED_BLANK, IGNORED_REGEX, IGNORED_DUPLICATE, IGNORED_NONE,
} from '../src/lib/normalize';
import type { CompareOptions } from '../src/lib/normalize';

const keys = (text: string, o: Partial<CompareOptions>) => normalizeSide(text, o).keys;

test('splitLines: LF, CRLF, final newline and empty input', () => {
  expect(splitLines('').lines).toEqual([]);
  const a = splitLines('a\nb\n');
  expect(a.lines).toEqual(['a', 'b']);
  expect(a.finalNewline).toBe(true);
  const b = splitLines('a\r\nb');
  expect(b.lines).toEqual(['a', 'b']);
  expect(Array.from(b.cr)).toEqual([1, 0]);
  expect(b.finalNewline).toBe(false);
  expect(b.eol).toEqual({ crlf: 1, lf: 0, cr: 0 });
  expect(splitLines('\n').lines).toEqual(['']);
});

test('splitLines: old Mac CR-only text', () => {
  const r = splitLines('a\rb\r');
  expect(r.lines).toEqual(['a', 'b']);
  expect(r.eol.cr).toBe(2);
});

test('ignore line endings: CRLF vs LF equal when on, different when off', () => {
  const lf = 'one\ntwo\n';
  const crlf = 'one\r\ntwo\r\n';
  expect(keys(lf, { ignoreLineEndings: true })).toEqual(keys(crlf, { ignoreLineEndings: true }));
  expect(keys(lf, { ignoreLineEndings: false })).not.toEqual(keys(crlf, { ignoreLineEndings: false }));
  // display text never shows the CR
  expect(normalizeSide(crlf, { ignoreLineEndings: false }).display).toEqual(['one', 'two']);
});

test('missing newline at end of file counts only when line endings are compared', () => {
  expect(keys('a\nb', { ignoreLineEndings: false })).not.toEqual(keys('a\nb\n', { ignoreLineEndings: false }));
  expect(keys('a\nb', { ignoreLineEndings: true })).toEqual(keys('a\nb\n', { ignoreLineEndings: true }));
});

test('ignore case', () => {
  const k = makeKeyFn({ ignoreCase: true });
  expect(k('Hello World')).toBe(k('hello WORLD'));
  expect(makeKeyFn({})('Hello')).not.toBe(makeKeyFn({})('hello'));
});

test('ignore all whitespace', () => {
  const k = makeKeyFn({ ignoreAllWhitespace: true });
  expect(k('a b\tc')).toBe(k('abc'));
  expect(k('  x  =  1 ')).toBe('x=1');
});

test('trim leading/trailing whitespace only', () => {
  const k = makeKeyFn({ trimWhitespace: true });
  expect(k('   a b  ')).toBe('a b');
  expect(k('a  b')).not.toBe(k('a b'));
});

test('collapse internal whitespace', () => {
  const k = makeKeyFn({ collapseWhitespace: true });
  expect(k('a   \t b')).toBe('a b');
  expect(k(' a'), 'collapse keeps one leading space').toBe(' a');
  const both = makeKeyFn({ collapseWhitespace: true, trimWhitespace: true });
  expect(both('  a    b  ')).toBe('a b');
});

test('ignore blank lines marks whitespace-only lines and keeps them out of keys', () => {
  const r = normalizeSide('a\n\n   \nb\n', { ignoreBlankLines: true });
  expect(r.keys).toEqual(['a', 'b']);
  expect(Array.from(r.ignored)).toEqual([IGNORED_NONE, IGNORED_BLANK, IGNORED_BLANK, IGNORED_NONE]);
  expect(Array.from(r.order)).toEqual([0, 3]);
});

test('sort lines keeps original indexes in order[]', () => {
  const r = normalizeSide('c\na\nb\n', { sortLines: true });
  expect(r.keys).toEqual(['a', 'b', 'c']);
  expect(Array.from(r.order)).toEqual([1, 2, 0]);
  expect(r.reordered).toBe(true);
});

test('remove duplicates keeps the first occurrence, in original order', () => {
  const r = normalizeSide('b\na\nb\nc\na\n', { uniqueLines: true });
  expect(r.keys).toEqual(['b', 'a', 'c']);
  expect(r.ignored[2]).toBe(IGNORED_DUPLICATE);
  expect(r.ignored[4]).toBe(IGNORED_DUPLICATE);
});

test('sort + unique', () => {
  const r = normalizeSide('b\na\nb\nc\na\n', { uniqueLines: true, sortLines: true });
  expect(r.keys).toEqual(['a', 'b', 'c']);
  expect(Array.from(r.order)).toEqual([1, 0, 3]);
});

test('unique uses the normalized key (ignore case)', () => {
  const r = normalizeSide('Foo\nfoo\nFOO\n', { uniqueLines: true, ignoreCase: true });
  expect(r.keys.length).toBe(1);
});

test('ignore regex: plain pattern and /pattern/flags', () => {
  const r = normalizeSide('keep\n# comment\n  # indented\nkeep2\n', { ignoreRegex: '^\\s*#' });
  expect(r.keys).toEqual(['keep', 'keep2']);
  expect(r.ignored[1]).toBe(IGNORED_REGEX);
  const r2 = normalizeSide('Timestamp=1\nx\ntimestamp=2\n', { ignoreRegex: '/^timestamp=/i' });
  expect(r2.keys).toEqual(['x']);
});

test('ignore regex validation', () => {
  expect(parseIgnoreRegex('a(').error?.startsWith('Invalid regex')).toBe(true);
  expect(parseIgnoreRegex('/x/q').error).toContain('Unknown regex flag');
  expect(parseIgnoreRegex('.*').error).toContain('empty text');
  expect(parseIgnoreRegex('').regex).toBe(null);
  // g flag is dropped so test() is not stateful
  const { regex } = parseIgnoreRegex('/a/g');
  expect(regex?.flags).toBe('');
  expect(() => normalizeSide('x', { ignoreRegex: '(' })).toThrow(/Invalid regex/);
});

test('Unicode NFC makes composed and decomposed forms equal', () => {
  const composed = 'café';
  const decomposed = 'café';
  expect(makeKeyFn({})(composed)).not.toBe(makeKeyFn({})(decomposed));
  expect(makeKeyFn({ unicodeNfc: true })(composed)).toBe(makeKeyFn({ unicodeNfc: true })(decomposed));
});

test('smart quotes become plain quotes', () => {
  const k = makeKeyFn({ smartQuotes: true });
  expect(k('“Hi”, it’s ‘ok’')).toBe('"Hi", it\'s \'ok\'');
});

test('display keeps the original text whatever the options', () => {
  const r = normalizeSide('  Hello  World\r\n', { ignoreCase: true, ignoreAllWhitespace: true, ignoreLineEndings: true });
  expect(r.display).toEqual(['  Hello  World']);
  expect(r.keys).toEqual(['helloworld']);
});

test('JSON mode replaces the text with canonical JSON lines', () => {
  const r = normalizeSide('{"b":1,"a":[true,null]}', { jsonMode: true });
  expect(r.display).toEqual(['{', '  "a": [', '    true,', '    null', '  ],', '  "b": 1', '}']);
});

test('comparedText rebuilds the compared lines (for the patch)', () => {
  const side = normalizeSide('a\r\nb', { ignoreLineEndings: false });
  expect(comparedText(side, { ignoreLineEndings: false })).toBe('a\r\nb');
  const side2 = normalizeSide('x\n\ny\n', { ignoreBlankLines: true });
  expect(comparedText(side2, { ignoreBlankLines: true })).toBe('x\ny\n');
});
