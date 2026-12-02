import { readFileSync, readdirSync, statSync, writeFileSync, existsSync, createReadStream } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { renderServiceWorker } from './build/sw';

const root = dirname(fileURLToPath(import.meta.url));
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
const require = createRequire(import.meta.url);
const cmapsDir = join(dirname(require.resolve('pdfjs-dist/package.json')), 'cmaps');

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p));
  }
  return out;
}

// Dev only: the React refresh preamble and Vite's style injection are inline,
// so the strict CSP meta is removed while serving source. Builds keep it.
function devCsp(): Plugin {
  return {
    name: 'diff-desk:dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
    },
  };
}

// pdf.js character maps (CJK / CID-font PDFs), served from ./cmaps/.
function pdfCmaps(): Plugin {
  return {
    name: 'diff-desk:pdf-cmaps',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/cmaps\/([\w.-]+\.bcmap)$/.exec((req.url || '').split('?')[0] || '');
        const file = m ? join(cmapsDir, m[1]!) : '';
        if (!file || !existsSync(file)) { next(); return; }
        res.setHeader('Content-Type', 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const name of readdirSync(cmapsDir)) {
        if (!name.endsWith('.bcmap')) continue;
        this.emitFile({ type: 'asset', fileName: `cmaps/${name}`, source: readFileSync(join(cmapsDir, name)) });
      }
    },
  };
}

// Writes dist/sw.js once everything (bundle + public/) is on disk.
function serviceWorker(): Plugin {
  let outDir = '';
  return {
    name: 'diff-desk:service-worker',
    apply: 'build',
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(version, walk(outDir)));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), devCsp(), pdfCmaps(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  preview: { host: '127.0.0.1' },
  server: { host: '127.0.0.1' },
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    environment: 'node',
    testTimeout: 60000,
  },
});
