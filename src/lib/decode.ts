// File-kind detection and text decoding. Pure (no DOM): used by the extract
// worker and by the tests.

export type FileKind = 'text' | 'pdf' | 'docx' | 'doc';

export function fileKind(name: string, mime = ''): FileKind {
  const n = name.toLowerCase();
  if (n.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (n.endsWith('.docx')) return 'docx';
  if (n.endsWith('.doc')) return 'doc';
  return 'text';
}

export function detectEncoding(bytes: Uint8Array): { enc: '' | 'utf-8' | 'utf-16le' | 'utf-16be'; bom: number } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { enc: 'utf-8', bom: 3 };
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { enc: 'utf-16le', bom: 2 };
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { enc: 'utf-16be', bom: 2 };
  return { enc: '', bom: 0 };
}

export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

export interface Decoded {
  text: string;
  encoding: string;
  binary: boolean;
}

// UTF-8 / UTF-16 with a BOM, then strict UTF-8, then Windows-1252 as the fallback.
export function decodeText(buf: ArrayBuffer | Uint8Array): Decoded {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const { enc, bom } = detectEncoding(bytes);
  const body = bytes.subarray(bom);
  if (enc) return { text: new TextDecoder(enc).decode(body), encoding: `${enc.toUpperCase()} (BOM)`, binary: false };
  const binary = looksBinary(bytes);
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: 'UTF-8', binary };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(body), encoding: 'Windows-1252 (not valid UTF-8)', binary };
  }
}

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

// mammoth ends every paragraph with a blank line; one paragraph per line diffs better.
export function docxLines(raw: string): string {
  return raw.replace(/\n\n/g, '\n');
}

export interface PdfTextItem {
  str?: unknown;
  hasEOL?: boolean;
}

// Text of one PDF page from pdf.js text-content items; every page ends with a newline.
export function pageText(items: readonly PdfTextItem[]): string {
  let text = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    text += item.str;
    if (item.hasEOL) text += '\n';
  }
  if (text && !text.endsWith('\n')) text += '\n';
  return text;
}
