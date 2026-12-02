# Changelog
<!-- new versions go below this line -->
## 1.0.0 - 2026-12-02
- First release of the TypeScript + React + Vite version, ported from the plain-JS Diff Desk (local-tools/sites/diff) with the same behaviour, options and limits.
- Line diff of two inputs (paste, open or drop a file; drop two files to fill both sides) with word or character highlighting inside changed lines.
- Inputs: any text or code file (UTF-8, UTF-16 with BOM, Windows-1252 fallback), PDF (text via pdf.js, page by page) and DOCX (raw text via mammoth in a Web Worker). Shows file name, size, line count, encoding; Swap and Clear.
- Options, applied before the diff while the original lines stay on screen: ignore case, ignore all whitespace, trim, collapse internal whitespace, ignore blank lines, ignore line endings (CRLF / LF / missing final newline), sort lines, remove duplicates, JSON mode (sorted keys, 2-space canonical form, exact number literals, line/column errors), ignore lines matching a regex, Unicode NFC, smart quotes as plain quotes.
- Side-by-side and unified views, virtualized (only visible rows in the DOM), one shared horizontal scroll, line numbers, collapse unchanged regions with N lines of context and expand controls, wrap toggle.
- Next / previous change (buttons, n / p keys), Ctrl+Enter compares, summary (added, removed, changed, unchanged, similarity, ignored) and timings.
- Copy or download a unified patch (jsdiff createTwoFilesPatch) built in the worker from the compared text.
- Diff runs in a Web Worker with progress and Cancel; jsdiff timeout and maxEditLength end pathological diffs with a clear message.
- Offline PWA (service worker generated at build with the exact file list), strict CSP without inline scripts, no storage, no network calls. `base: './'` build that also runs from a custom `app://` protocol.
