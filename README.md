# Diff Desk

A diff checker for documents, code and JSON that runs entirely in the browser. Nothing is uploaded or stored; a refresh clears everything.

Planned URL: https://diff-desk.pages.dev

TypeScript + React + Vite port of the plain-JS reference in `local-tools/sites/diff` (same behaviour, options, limits and tests).

## What it does

- **Inputs** (left = original, right = changed): paste into the box, use **Open file…**, or drop a file on either side (drop two files at once to fill both). Any text or code file (txt, md, json, csv, xml, yaml, html, js, java, py, sql, log, …), **PDF** (text extracted with pdf.js, page by page, in pdf.js's own worker) and **DOCX** (raw text with mammoth, in a Web Worker). Each side shows file name, size, line count and encoding. **Swap** and **Clear**.
- **Options** (normalization before diffing; the original lines stay on screen):
  ignore case · ignore all whitespace · ignore leading/trailing whitespace · collapse internal whitespace · ignore blank lines · ignore line endings (CRLF vs LF, and a missing final newline; on by default, and the summary says when the two sides use different endings) · sort lines · remove duplicate lines (sort + unique = both) · **JSON mode** (parse both sides, sort object keys recursively, pretty-print with 2 spaces; number literals are kept exactly, duplicate keys are kept, invalid JSON reports line and column) · ignore lines matching a regex (`pattern` or `/pattern/flags`, validated) · Unicode NFC · smart quotes as plain quotes.
  Lines left out by the blank-line, regex or duplicate options are still shown, dimmed, in place.
- **Views**: side by side (one scroll for both sides, shared horizontal scroll, line numbers on both sides) and unified (`-` / `+` with old and new line numbers). Word or character highlighting inside changed line pairs. Collapse unchanged regions with N lines of context (default 3) and expand controls (first 20, all, last 20). Wrap toggle. Phone width starts in unified view.
- **Navigation**: Prev / Next buttons and the `n` / `p` keys (when focus is not in a text field). `Ctrl+Enter` compares.
- **Summary**: lines added, removed, changed, unchanged, similarity (unchanged × 2 ÷ compared lines on both sides), ignored lines, and timings.
- **Patch**: copy or download a unified diff (`.patch`) made with jsdiff `createTwoFilesPatch`, using the same normalization as the view (with options on, it is a patch of the compared text, not always applicable to the raw files).

## Limits (honest)

- Up to 200 MB per side is accepted; inputs over 1 M characters are kept out of the text box (they cannot be edited in place, only cleared or replaced).
- Very different inputs (edit distance in the tens of thousands of lines) can be slow: the diff gives up after the chosen limit (5, 20 or 60 s, or 100,000 line edits) with a message, and **Cancel** stops it at once (the worker is terminated).
- Word/character highlighting is skipped for line pairs over 20,000 characters; lines over 50,000 characters are cut in the view (the diff still uses the full line).
- PDF: text only; scanned PDFs (images) have no text, there is no OCR. Password-protected PDFs are refused. Text order follows the PDF's content stream, so a reflowed document can show extra changes. Page breaks are not marked.
- DOCX: raw text only (one paragraph per line); formatting, table layout, comments and tracked changes are not compared. Old binary `.doc` files are not supported.
- Sort lines: line numbers shown are the original positions. JSON mode: the view shows the canonical text with its own line numbers.
- Under a plain `file://` URL Chrome blocks module workers; serve `dist/` over http, or load it in Electron through a privileged custom protocol (`app://`). The service worker registers only over http(s) (and the browser allows it only on https and localhost).

## Develop

```sh
npm install          # uses the public registry (.npmrc)
npm run dev          # http://127.0.0.1:8102/ (the strict CSP meta is removed in dev only: React refresh needs inline code)
npm run check        # typecheck + tests + production build
npm run build        # dist/
npm run preview      # serve dist/ on http://127.0.0.1:8102/
npm run lint         # ESLint (typescript-eslint + react-hooks)
```

`dist/` is static: any static host works. `public/_headers` carries the CSP and security headers for Cloudflare Pages.

## Layout

- `src/lib/`: pure TypeScript, no DOM: `normalize.ts`, `json-canon.ts`, `rows.ts`, `engine.ts`, `inline.ts`, `layout.ts` (virtualization math), `decode.ts` (encodings, file kinds, PDF page text), `format.ts`, `protocol.ts` (worker messages, error mapping).
- `src/workers/`: `diff.worker.ts` (normalize + diff + rows + patch; keeps the last compare so the patch needs no second upload of the text), `extract.worker.ts` (text decoding, DOCX via mammoth's prebuilt browser bundle, loaded on first use).
- `src/components/`: `DiffViewer.tsx` (virtualized renderer: only visible rows are rendered, horizontal offset is a CSS variable so horizontal scrolling never re-renders), `SidePanel.tsx`, `Controls.tsx`, `Summary.tsx`, `Footer.tsx`. `src/App.tsx` holds the page logic; `src/pdf.ts` drives pdf.js (loaded on the first PDF).
- State: React state for small UI values only. Input text lives in the text boxes and refs, the compare result in a small external store (`src/store.ts`), the normalized sides in the worker.
- `build/`: the CSP string and the service-worker generator used by `vite.config.ts`. The SW precaches every file in `dist/` (cache name `diff-desk-v<VERSION>`, old caches removed on activate, cache-first). pdf.js character maps are copied to `dist/cmaps/`.
- `test/`: vitest. Every case from the reference `node --test` suite is ported with the same inputs and expectations, plus tests for the new modules, the worker message protocol, a server-side render smoke test, and a build test that checks `dist/` (every file precached, versions agree, no inline scripts, CSP present and equal to `_headers`).

## Versioning

`VERSION`, `package.json` `version` and the `## x.y.z` line in `CHANGELOG.md` move together (a test checks). The footer and the service-worker cache name read `VERSION` at build time.

## Dependencies

Runtime: react, react-dom, diff 8.0.2, pdfjs-dist 4.10.38, mammoth 1.9.0, all bundled by Vite (no CDN). No other runtime dependency.
