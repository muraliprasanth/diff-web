// The service worker must precache every file the build serves, and nothing
// that does not exist. Builds the app once into a temporary folder.
import { test, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { Footer } from '../src/components/Footer';
import { CSP_HEADER, CSP_META } from '../build/csp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let out = '';

function walk(dir: string, base = dir): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files.push(...walk(p, base));
    else files.push(relative(base, p).split('\\').join('/'));
  }
  return files;
}

function precacheList(): string[] {
  const src = readFileSync(join(out, 'sw.js'), 'utf8');
  const m = /const PRECACHE = (\[[\s\S]*?\]);/.exec(src);
  if (!m) throw new Error('PRECACHE list not found in sw.js');
  return JSON.parse(m[1]!) as string[];
}

function sources(dir: string): string[] {
  return walk(dir).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => join(dir, f));
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'diff-desk-build-'));
  await build({ root, logLevel: 'error', build: { outDir: out, emptyOutDir: true } });
}, 120000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

test('every precached file exists', () => {
  for (const f of precacheList()) {
    if (f === './') continue;
    expect(existsSync(join(out, f)), `missing: ${f}`).toBe(true);
  }
});

test('every served file is precached', () => {
  const list = new Set(precacheList());
  const missing = walk(out).filter((f) => !['sw.js', '_headers'].includes(f) && !list.has(f));
  expect(missing).toEqual([]);
});

test('sw.js version matches VERSION', () => {
  const v = readFileSync(join(root, 'VERSION'), 'utf8').trim();
  expect(readFileSync(join(out, 'sw.js'), 'utf8')).toContain(`const VERSION = ${JSON.stringify(v)};`);
  expect((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version).toBe(v);
  expect(renderToStaticMarkup(createElement(Footer, { version: v }))).toContain(`data-site-version="">v${v}<`);
  expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toContain(`## ${v} - `);
});

test('index.html: no inline scripts or handlers, CSP present, relative paths only', () => {
  for (const f of [join(root, 'index.html'), join(out, 'index.html')]) {
    const html = readFileSync(f, 'utf8');
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${CSP_META}">`);
    expect(html, `${f}: inline <script>`).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html, `${f}: inline event handler`).not.toMatch(/\son[a-z]+=/i);
    expect(html, `${f}: absolute path`).not.toMatch(/(src|href)="\/(?!\/)/);
    expect(html).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  }
  expect(readFileSync(join(out, '_headers'), 'utf8')).toContain(`Content-Security-Policy: ${CSP_HEADER}\n`);
});

test('no storage APIs or network calls in the tool code', () => {
  for (const f of [...sources(join(root, 'src')), ...walk(out).filter((x) => x.endsWith('.js') && !x.includes('pdf')).map((x) => join(out, x))]) {
    const src = readFileSync(f, 'utf8');
    expect(src, f).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|XMLHttpRequest|sendBeacon|WebSocket/);
    if (f.startsWith(join(root, 'src'))) expect(src, f).not.toMatch(/fetch\(/);
  }
});
