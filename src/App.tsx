// Diff Desk: page logic. Heavy work runs in the diff / extract workers and in
// pdf.js's own worker. Nothing is uploaded or stored: all state is in memory.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Controls, TIMEOUTS } from './components/Controls';
import type { ViewSettings } from './components/Controls';
import { DiffViewer } from './components/DiffViewer';
import type { DiffViewerHandle, ViewModel } from './components/DiffViewer';
import { Footer } from './components/Footer';
import { SidePanel, blankMeta } from './components/SidePanel';
import type { Side, SideMeta } from './components/SidePanel';
import { Summary } from './components/Summary';
import type { SummaryTiming } from './components/Summary';
import { useDiffWorker, useExtractWorker, WorkerError } from './hooks/useWorkers';
import { fileKind } from './lib/decode';
import { clampContext, counterText, countLines, fmt, fmtMs, patchFileName, sizeLabel } from './lib/format';
import { DEFAULT_OPTIONS, parseIgnoreRegex } from './lib/normalize';
import type { BoolOption, CompareOptions } from './lib/normalize';
import { buildDisplay, buildUnified, expandGap } from './lib/rows';
import type { ExpandDir, ExpandedMap, Rows } from './lib/rows';
import type { Stage } from './lib/engine';
import type { CompareReply, ErrorKind } from './lib/protocol';
import type { ViewMode } from './lib/layout';
import { extractPdfText } from './pdf';
import { createStore, useStore } from './store';

const EDITABLE_MAX_CHARS = 1_000_000; // larger inputs stay out of the textarea (and the DOM)
const AUTO_RECOMPARE_MAX = 2_000_000; // re-compare while typing only below this total size
const FILE_MAX_BYTES = 200 * 1024 * 1024;
const MAX_EDIT_LENGTH = 100000;

const STAGE_TEXT: Record<Stage, string> = {
  'normalize-left': 'Normalizing the left side',
  'normalize-right': 'Normalizing the right side',
  diff: 'Computing the line diff',
  rows: 'Building rows',
};

interface ResultState {
  reply: CompareReply;
  options: CompareOptions;
}

type Status = { text: string; kind: '' | 'error' };
type Progress = { value: number | null } | null;

// Unified entries are built on first use, once per result.
const unifiedCache = new WeakMap<ResultState, Rows>();
function unifiedOf(r: ResultState): Rows {
  let u = unifiedCache.get(r);
  if (!u) {
    u = buildUnified(r.reply.rows);
    unifiedCache.set(r, u);
  }
  return u;
}

function initialMode(): ViewMode {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 720px)').matches ? 'unified' : 'split';
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'offscreen';
    document.body.append(ta);
    ta.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function App() {
  // --- state -----------------------------------------------------------------
  const [resultStore] = useState(() => createStore<ResultState | null>(null));
  const result = useStore(resultStore);
  const [meta, setMetaState] = useState<Record<Side, SideMeta>>({ left: blankMeta(), right: blankMeta() });
  const [options, setOptions] = useState<CompareOptions>({ ...DEFAULT_OPTIONS });
  const [view, setView] = useState<ViewSettings>(() => ({ mode: initialMode(), inlineMode: 'words', collapse: true, context: '3', wrap: false }));
  const [timeoutS, setTimeoutS] = useState<number>(TIMEOUTS[1]);
  const [regexError, setRegexError] = useState('');
  const [status, setStatusState] = useState<Status>({ text: 'Paste or open two inputs, then press Compare.', kind: '' });
  const [progress, setProgress] = useState<Progress>(null);
  const [busyKind, setBusyKind] = useState<'' | 'load' | 'compare'>('');
  const [expanded, setExpanded] = useState<Record<ViewMode, ExpandedMap>>({ split: new Map(), unified: new Map() });
  const [timing, setTiming] = useState<{ result: ResultState; t: SummaryTiming } | null>(null);
  const [counter, setCounter] = useState<{ model: ViewModel | null; idx: number }>({ model: null, idx: -1 });

  // Values read by handlers, timers and workers (always current, never rendered).
  const metaRef = useRef(meta);
  const optionsRef = useRef(options);
  const viewRef = useRef(view);
  const timeoutRef = useRef(timeoutS);
  const fileText = useRef<Record<Side, string>>({ left: '', right: '' });
  const taLeft = useRef<HTMLTextAreaElement>(null);
  const taRight = useRef<HTMLTextAreaElement>(null);
  const busy = useRef<{ kind: 'load' | 'compare'; cancel: () => void } | null>(null);
  const seq = useRef(0);
  const hasCompared = useRef(false);
  const lastErrorKind = useRef<ErrorKind | ''>('');
  const typingTimer = useRef(0);
  const pendingRender = useRef<{ result: ResultState; t0: number; t1: number } | null>(null);
  const viewer = useRef<DiffViewerHandle>(null);

  const diff = useDiffWorker();
  const extract = useExtractWorker();

  const ta = useCallback((side: Side) => (side === 'left' ? taLeft.current : taRight.current), []);

  const setStatus = useCallback((text: string, kind: '' | 'error' = '') => setStatusState({ text, kind }), []);

  const setMeta = useCallback((side: Side, m: SideMeta) => {
    metaRef.current = { ...metaRef.current, [side]: m };
    setMetaState(metaRef.current);
  }, []);

  const startBusy = useCallback((kind: 'load' | 'compare', cancel: () => void) => {
    busy.current = { kind, cancel };
    setBusyKind(kind);
    setProgress({ value: null });
  }, []);

  const endBusy = useCallback(() => {
    busy.current = null;
    setBusyKind('');
    setProgress(null);
  }, []);

  // A loaded file keeps its exact text (a textarea would turn CRLF into LF);
  // once the user edits it, the textarea is the source.
  const textOf = useCallback((side: Side): string => {
    const m = metaRef.current[side];
    if (m.big || (m.name && !m.edited)) return fileText.current[side];
    return ta(side)?.value ?? '';
  }, [ta]);

  const setSideText = useCallback((side: Side, text: string, partial: Partial<SideMeta>) => {
    const m: SideMeta = { ...blankMeta(), ...partial, big: false };
    fileText.current[side] = text;
    const el = ta(side);
    if (text.length > EDITABLE_MAX_CHARS) {
      m.big = true;
      if (el) el.value = '';
    } else if (el) {
      el.value = text;
    }
    m.lines = countLines(text);
    setMeta(side, m);
  }, [setMeta, ta]);

  const clearSide = useCallback((side: Side) => {
    fileText.current[side] = '';
    const el = ta(side);
    if (el) el.value = '';
    setMeta(side, blankMeta());
  }, [setMeta, ta]);

  const validateRegex = useCallback((): boolean => {
    const r = parseIgnoreRegex(optionsRef.current.ignoreRegex);
    setRegexError(r.error || '');
    return r.error === undefined;
  }, []);

  // --- compare ---------------------------------------------------------------
  const compare = useCallback(async (): Promise<void> => {
    window.clearTimeout(typingTimer.current);
    if (busy.current && busy.current.kind === 'load') return;
    if (!validateRegex()) {
      setStatus('Fix the ignore regex first.', 'error');
      return;
    }
    const left = textOf('left');
    const right = textOf('right');
    // A newer compare always replaces one still running.
    if (busy.current && busy.current.kind === 'compare') {
      diff.kill();
      endBusy();
    }
    const my = ++seq.current;
    if (!left && !right) {
      resultStore.set(null);
      setStatus('Paste text or open a file on both sides, then compare.');
      return;
    }
    const opts: CompareOptions = { ...optionsRef.current, ignoreRegex: optionsRef.current.ignoreRegex.trim() };
    const t0 = performance.now();
    let stage = 'Starting';
    const tick = window.setInterval(() => {
      setStatus(`${stage}… ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }, 250);
    startBusy('compare', () => {
      window.clearInterval(tick);
      diff.kill();
      endBusy();
      setStatus('Compare cancelled.');
    });
    if (left.length + right.length > 2_000_000) setStatus('Comparing…');
    try {
      const res = await diff.ask(
        { type: 'compare', left, right, options: opts, limits: { timeoutMs: timeoutRef.current * 1000, maxEditLength: MAX_EDIT_LENGTH } },
        (m) => {
          stage = STAGE_TEXT[m.stage] || 'Working';
          const frac = m.total > 0 ? m.done / m.total : 1;
          if (m.stage === 'normalize-left') setProgress({ value: 0.3 * frac });
          else if (m.stage === 'normalize-right') setProgress({ value: 0.3 + 0.3 * frac });
          else if (m.stage === 'diff') setProgress({ value: null });
          else setProgress({ value: 0.95 });
        },
      );
      window.clearInterval(tick);
      if (my !== seq.current || res.type !== 'result') return;
      diff.markResult();
      hasCompared.current = true;
      lastErrorKind.current = '';
      const next: ResultState = { reply: res, options: opts };
      pendingRender.current = { result: next, t0, t1: performance.now() };
      setExpanded({ split: new Map(), unified: new Map() });
      resultStore.set(next);
      endBusy();
    } catch (err) {
      window.clearInterval(tick);
      if (my !== seq.current) return;
      endBusy();
      const kind = err instanceof WorkerError ? err.kind : 'error';
      if (kind === 'cancelled') return;
      lastErrorKind.current = kind;
      setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [diff, endBusy, resultStore, setStatus, startBusy, textOf, validateRegex]);

  // The viewer has the rows of a model on screen: report timings once per result.
  const onRendered = useCallback((m: ViewModel) => {
    const pr = pendingRender.current;
    const r = resultStore.get();
    if (!pr || pr.result !== r || (m.entries !== r.reply.rows && m.entries !== unifiedCache.get(r))) return;
    pendingRender.current = null;
    const t2 = performance.now();
    setTiming({ result: r, t: { workerMs: pr.t1 - pr.t0, renderMs: t2 - pr.t1 } });
    const s = r.reply.stats;
    const diffs = s.added + s.deleted + s.changed;
    setStatus(diffs
      ? `Compared in ${fmtMs(t2 - pr.t0)}: ${fmt.format(diffs)} line${diffs === 1 ? '' : 's'} differ.`
      : `Compared in ${fmtMs(t2 - pr.t0)}: no differences with the current options.`);
  }, [resultStore, setStatus]);

  // --- files -----------------------------------------------------------------
  const loadFile = useCallback(async (side: Side, file: File): Promise<void> => {
    if (busy.current) busy.current.cancel();
    const kind = fileKind(file.name, file.type);
    if (kind === 'doc') {
      setStatus(`${file.name}: the old binary .doc format is not supported. Save it as .docx and try again.`, 'error');
      return;
    }
    if (file.size > FILE_MAX_BYTES) {
      setStatus(`${file.name} is ${sizeLabel(file.size)}; the limit is ${sizeLabel(FILE_MAX_BYTES)} per side.`, 'error');
      return;
    }
    const my = ++seq.current;
    const ctrl = new AbortController();
    startBusy('load', () => {
      ctrl.abort();
      extract.kill();
      endBusy();
      setStatus(`Loading ${file.name} cancelled.`);
    });
    setStatus(`Reading ${file.name} (${sizeLabel(file.size)}) into the ${side} side…`);
    try {
      let text: string;
      let m: Partial<SideMeta> = { name: file.name, size: file.size, kind };
      if (kind === 'pdf') {
        const r = await extractPdfText(file, {
          signal: ctrl.signal,
          onProgress: (pg, n) => {
            setProgress({ value: pg / n });
            setStatus(`Extracting text from ${file.name}: page ${pg} of ${n}…`);
          },
        });
        text = r.text;
        m = { ...m, pages: r.pages, encoding: 'PDF text' };
        if (!text.trim()) m.note = 'no text found (scanned PDF? OCR is not supported)';
      } else {
        const r = await extract.run(file, kind, (stage) => {
          if (stage === 'docx') setStatus(`Extracting text from ${file.name}…`);
        });
        text = r.text;
        m = { ...m, encoding: r.encoding };
        if (r.binary) m.note = 'looks like a binary file; the diff may be meaningless';
        if (r.warnings) m.note = `${r.warnings} part(s) of the document could not be read`;
      }
      if (my !== seq.current) return;
      endBusy();
      setSideText(side, text, m);
      const other: Side = side === 'left' ? 'right' : 'left';
      const isJson = (s: SideMeta) => /\.json$/i.test(s.name);
      const tip = isJson(metaRef.current.left) && isJson(metaRef.current.right) && !optionsRef.current.jsonMode
        ? ' Tip: turn on JSON mode to ignore key order and formatting.'
        : '';
      setStatus(`Loaded ${file.name} into the ${side} side.${tip}`);
      if (textOf(other) || hasCompared.current) void compare();
    } catch (err) {
      if (my !== seq.current) return;
      endBusy();
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setStatus(`Could not read ${file.name}: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [compare, endBusy, extract, setSideText, setStatus, startBusy, textOf]);

  const loadTwo = useCallback(async (files: File[]) => {
    await loadFile('left', files[0]!);
    await loadFile('right', files[1]!);
  }, [loadFile]);

  const onDropText = useCallback((side: Side, text: string) => {
    setSideText(side, text, {});
    if (hasCompared.current) void compare();
  }, [compare, setSideText]);

  const onInput = useCallback((side: Side) => {
    const m = metaRef.current[side];
    if (m.name) {
      if (!m.edited) fileText.current[side] = '';
      setMeta(side, { ...m, edited: true, lines: countLines(ta(side)?.value ?? '') });
    }
    if (!hasCompared.current) return;
    window.clearTimeout(typingTimer.current);
    const total = textOf('left').length + textOf('right').length;
    if (total <= AUTO_RECOMPARE_MAX) typingTimer.current = window.setTimeout(() => void compare(), 350);
  }, [compare, setMeta, ta, textOf]);

  const onClear = useCallback((side: Side) => {
    clearSide(side);
    if (hasCompared.current) void compare();
  }, [clearSide, compare]);

  const swap = useCallback(() => {
    const lt = textOf('left');
    const rt = textOf('right');
    const lm = metaRef.current.left;
    const rm = metaRef.current.right;
    setSideText('left', rt, rm);
    setSideText('right', lt, lm);
    if (hasCompared.current) void compare();
  }, [compare, setSideText, textOf]);

  // A file dropped outside the two cards must not navigate away from the page.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length >= 2) void loadTwo(files);
      else if (files.length === 1) void loadFile(textOf('left') ? 'right' : 'left', files[0]!);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [loadFile, loadTwo, textOf]);

  // --- options and view ------------------------------------------------------------
  const onOption = useCallback((key: BoolOption, value: boolean) => {
    optionsRef.current = { ...optionsRef.current, [key]: value };
    setOptions(optionsRef.current);
    if (hasCompared.current) void compare();
  }, [compare]);

  const onRegexInput = useCallback((value: string) => {
    optionsRef.current = { ...optionsRef.current, ignoreRegex: value };
    setOptions(optionsRef.current);
    validateRegex();
  }, [validateRegex]);

  const committedRegex = useRef('');
  const onRegexCommit = useCallback(() => {
    const v = optionsRef.current.ignoreRegex;
    if (v === committedRegex.current) return;
    committedRegex.current = v;
    if (hasCompared.current && validateRegex()) void compare();
  }, [compare, validateRegex]);

  const onRegexEnter = useCallback(() => {
    committedRegex.current = optionsRef.current.ignoreRegex;
    if (validateRegex()) void compare();
  }, [compare, validateRegex]);

  const onTimeout = useCallback((s: number) => {
    timeoutRef.current = s;
    setTimeoutS(s);
    if (lastErrorKind.current === 'too-complex') void compare();
  }, [compare]);

  const onView = useCallback((patch: Partial<ViewSettings>) => {
    viewRef.current = { ...viewRef.current, ...patch };
    setView(viewRef.current);
    if ('collapse' in patch || 'context' in patch) setExpanded({ split: new Map(), unified: new Map() });
  }, []);

  const context = clampContext(view.context);

  const model = useMemo((): ViewModel | null => {
    if (!result) return null;
    const entries = view.mode === 'split' ? result.reply.rows : unifiedOf(result);
    const d = buildDisplay(entries, { collapse: view.collapse, context, expanded: expanded[view.mode] });
    return {
      mode: view.mode,
      entries,
      items: d.items,
      gaps: d.gaps,
      changeStarts: d.changeStarts,
      left: result.reply.left,
      right: result.reply.right,
      inlineMode: view.inlineMode,
      ignoreCase: result.options.ignoreCase,
      strictEol: !result.options.ignoreLineEndings && !result.options.jsonMode,
      wrap: view.wrap,
    };
  }, [result, view.mode, view.collapse, view.inlineMode, view.wrap, context, expanded]);

  const modelRef = useRef(model);
  useEffect(() => {
    modelRef.current = model;
  }, [model]);

  const onExpand = useCallback((g: number, dir: ExpandDir) => {
    const m = modelRef.current;
    const gap = m?.gaps[g];
    if (!m || !gap) return;
    setExpanded((prev) => ({ ...prev, [m.mode]: expandGap(new Map(prev[m.mode]), gap, dir) }));
  }, []);

  const step = useCallback((dir: 1 | -1) => {
    const idx = viewer.current ? viewer.current.step(dir) : -1;
    setCounter({ model: modelRef.current, idx });
  }, []);

  // --- keyboard ----------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void compare();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName || '';
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || t?.isContentEditable) return;
      if (!modelRef.current) return;
      if (e.key === 'n') {
        e.preventDefault();
        step(1);
      }
      if (e.key === 'p') {
        e.preventDefault();
        step(-1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [compare, step]);

  // --- patch -------------------------------------------------------------------------
  const getPatch = useCallback(async (): Promise<string> => {
    if (!resultStore.get()) throw new Error('Compare first.');
    if (!diff.holdsResult()) await compare();
    if (!diff.holdsResult()) throw new Error('Compare first.');
    const r = await diff.ask({
      type: 'patch',
      leftName: metaRef.current.left.name || 'original',
      rightName: metaRef.current.right.name || 'changed',
      context: clampContext(viewRef.current.context),
    });
    if (r.type !== 'patch') throw new Error('Unexpected reply from the diff worker');
    return r.patch;
  }, [compare, diff, resultStore]);

  const patchFailed = useCallback((err: unknown) => {
    if (err instanceof WorkerError && err.kind === 'cancelled') return;
    setStatus(`Patch failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }, [setStatus]);

  const copyPatch = useCallback(async () => {
    try {
      setStatus('Building patch…');
      const patch = await getPatch();
      const ok = await copyText(patch);
      if (ok) setStatus(`Unified diff copied (${sizeLabel(patch.length)}).`);
      else setStatus('Copy failed: the browser blocked clipboard access. Use Download instead.', 'error');
    } catch (err) {
      patchFailed(err);
    }
  }, [getPatch, patchFailed, setStatus]);

  const downloadPatch = useCallback(async () => {
    try {
      setStatus('Building patch…');
      const patch = await getPatch();
      const url = URL.createObjectURL(new Blob([patch], { type: 'text/x-diff' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = patchFileName(metaRef.current.left.name);
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(`Patch downloaded (${sizeLabel(patch.length)}).`);
    } catch (err) {
      patchFailed(err);
    }
  }, [getPatch, patchFailed, setStatus]);

  // --- render ----------------------------------------------------------------------------
  const blocks = model ? model.changeStarts.length : 0;
  const counterIdx = counter.model === model ? counter.idx : -1;

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <img src="icons/icon.svg" alt="" width={28} height={28} />
          <h1>Diff Desk</h1>
        </div>
        <p className="tagline">Compare text, code, JSON, PDF and Word files. Nothing leaves this device.</p>
      </header>

      <main>
        <section className="inputs" aria-label="Inputs">
          <SidePanel side="left" meta={meta.left} textareaRef={taLeft} onFile={loadFile} onFiles={loadTwo} onDropText={onDropText} onInput={onInput} onClear={onClear} />
          <div className="mid">
            <button type="button" className="btn icon-btn" id="swap" title="Swap left and right" aria-label="Swap left and right" onClick={swap}>
              ⇄<span className="swap-text"> Swap</span>
            </button>
          </div>
          <SidePanel side="right" meta={meta.right} textareaRef={taRight} onFile={loadFile} onFiles={loadTwo} onDropText={onDropText} onInput={onInput} onClear={onClear} />
        </section>

        <Controls
          busy={busyKind !== ''}
          view={view}
          options={options}
          regexError={regexError}
          timeoutS={timeoutS}
          onCompare={() => void compare()}
          onView={onView}
          onOption={onOption}
          onRegexInput={onRegexInput}
          onRegexCommit={onRegexCommit}
          onRegexEnter={onRegexEnter}
          onTimeout={onTimeout}
        />

        <section className="status-bar" aria-label="Status">
          <p id="status" role={status.kind === 'error' ? 'alert' : 'status'} aria-live="polite" data-kind={status.kind}>{status.text}</p>
          {progress && (progress.value === null ? <progress id="progress" max={1} /> : <progress id="progress" max={1} value={progress.value} />)}
          {busyKind && (
            <button type="button" className="btn" id="cancel" onClick={() => busy.current?.cancel()}>Cancel</button>
          )}
        </section>

        {result && model && (
          <section className="result" id="result" aria-label="Diff result">
            <Summary reply={result.reply} options={result.options} timing={timing && timing.result === result ? timing.t : null} />
            <div className="result-bar">
              <div className="nav">
                <button type="button" className="btn" id="prev" title="Previous change (p)" aria-keyshortcuts="p" disabled={!blocks} onClick={() => step(-1)}>↑ Prev</button>
                <button type="button" className="btn" id="next" title="Next change (n)" aria-keyshortcuts="n" disabled={!blocks} onClick={() => step(1)}>↓ Next</button>
                <span id="counter" className="muted" aria-live="polite">{counterText(blocks, counterIdx)}</span>
              </div>
              <div className="patch">
                <button type="button" className="btn" id="copy-patch" onClick={() => void copyPatch()}>Copy unified diff</button>
                <button type="button" className="btn" id="download-patch" onClick={() => void downloadPatch()}>Download .patch</button>
              </div>
            </div>
            <DiffViewer
              ref={viewer}
              model={model}
              nameLeft={meta.left.name || 'Original'}
              nameRight={meta.right.name || 'Changed'}
              onExpand={onExpand}
              onRendered={onRendered}
            />
          </section>
        )}
      </main>

      <Footer version={__APP_VERSION__} />
    </>
  );
}
