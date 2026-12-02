import { test, expect } from 'vitest';
import { decodeText, detectEncoding, docxLines, fileKind, isZip, looksBinary, pageText } from '../src/lib/decode';

test('file kind by name and type', () => {
  expect(fileKind('a.PDF')).toBe('pdf');
  expect(fileKind('scan', 'application/pdf')).toBe('pdf');
  expect(fileKind('report.docx')).toBe('docx');
  expect(fileKind('old.doc')).toBe('doc');
  expect(fileKind('main.java')).toBe('text');
  expect(fileKind('notes')).toBe('text');
});

test('BOM detection', () => {
  expect(detectEncoding(Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]))).toEqual({ enc: 'utf-8', bom: 3 });
  expect(detectEncoding(Uint8Array.from([0xff, 0xfe, 0x41, 0]))).toEqual({ enc: 'utf-16le', bom: 2 });
  expect(detectEncoding(Uint8Array.from([0xfe, 0xff, 0, 0x41]))).toEqual({ enc: 'utf-16be', bom: 2 });
  expect(detectEncoding(Uint8Array.from([0x41]))).toEqual({ enc: '', bom: 0 });
});

test('decode: UTF-8, UTF-16 with BOM, Windows-1252 fallback, binary flag', () => {
  expect(decodeText(new TextEncoder().encode('café\n'))).toEqual({ text: 'café\n', encoding: 'UTF-8', binary: false });
  const le = Uint8Array.from([0xff, 0xfe, 0x68, 0, 0x69, 0]);
  expect(decodeText(le)).toMatchObject({ text: 'hi', encoding: 'UTF-16LE (BOM)' });
  const be = Uint8Array.from([0xfe, 0xff, 0, 0x68, 0, 0x69]);
  expect(decodeText(be).text).toBe('hi');
  const bomUtf8 = Uint8Array.from([0xef, 0xbb, 0xbf, 0x78]);
  expect(decodeText(bomUtf8)).toMatchObject({ text: 'x', encoding: 'UTF-8 (BOM)' });
  // 0xE9 followed by a space is not valid UTF-8, so the text is decoded as Windows-1252.
  const cp1252 = Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x94]);
  expect(decodeText(cp1252)).toEqual({ text: 'caf\u00e9 \u201c\u201d', encoding: 'Windows-1252 (not valid UTF-8)', binary: false });
  expect(decodeText(Uint8Array.from([0x41, 0, 0x42])).binary).toBe(true);
  expect(looksBinary(new Uint8Array(0))).toBe(false);
});

test('zip signature and DOCX paragraph lines', () => {
  expect(isZip(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(true);
  expect(isZip(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(false);
  expect(docxLines('Title\n\nFirst paragraph\n\nSecond\n\n')).toBe('Title\nFirst paragraph\nSecond\n');
});

test('PDF page text: items joined, EOL kept, every page ends with a newline', () => {
  expect(pageText([{ str: 'Hello ', hasEOL: false }, { str: 'world', hasEOL: true }, { str: 'next' }])).toBe('Hello world\nnext\n');
  expect(pageText([{ str: 'a', hasEOL: true }])).toBe('a\n');
  expect(pageText([{ hasEOL: true }, { str: 5 }])).toBe('');
  expect(pageText([])).toBe('');
});
