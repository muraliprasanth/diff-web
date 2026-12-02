import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { precacheList, renderServiceWorker } from '../build/sw';
import { CSP_HEADER, CSP_META } from '../build/csp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('precache list: page root first, sorted, without sw.js, _headers and source maps', () => {
  expect(precacheList(['index.html', 'sw.js', '_headers', 'assets\\a.js', 'assets/a.js.map', 'cmaps/H.bcmap'])).toEqual([
    './', 'assets/a.js', 'cmaps/H.bcmap', 'index.html',
  ]);
});

test('generated service worker: versioned cache, old caches deleted, cache-first', () => {
  const src = renderServiceWorker('9.9.9', ['index.html', 'assets/app.js']);
  expect(src).toContain('const VERSION = "9.9.9";');
  expect(src).toContain('diff-desk-v${VERSION}');
  expect(src).toMatch(/caches\.delete/);
  expect(src).toMatch(/cache\.match\(req, \{ ignoreSearch: true, ignoreVary: true \}\)/);
  const list = JSON.parse(/const PRECACHE = (\[[\s\S]*?\]);/.exec(src)![1]!) as string[];
  expect(list).toEqual(['./', 'assets/app.js', 'index.html']);
});

test('CSP: meta in index.html and public/_headers agree; _headers has the extra headers', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  expect(meta).toBe(CSP_META);
  const headers = readFileSync(join(root, 'public/_headers'), 'utf8');
  expect(headers).toContain(`Content-Security-Policy: ${CSP_HEADER}\n`);
  expect(CSP_HEADER.startsWith(`${meta}; `)).toBe(true);
  expect(headers).toContain('X-Content-Type-Options: nosniff');
  expect(headers).toContain('Referrer-Policy: no-referrer');
  expect(headers).toContain('Permissions-Policy: camera=(), microphone=(), geolocation=()');
  expect(CSP_META).not.toMatch(/unsafe-eval|unsafe-inline/);
});
