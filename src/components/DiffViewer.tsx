// Virtualized diff view: only the rows on screen (plus a margin) are in the DOM.
// Horizontal scroll is one shared offset (CSS variable --sx) for both panes, so
// it never re-renders React; vertical scroll re-renders only the visible window.
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, Ref } from 'react';
import {
  ROW_EQUAL, ROW_CHANGE, ROW_DEL, ROW_ADD, ROW_IGN_LEFT, ROW_IGN_RIGHT, ROW_IGN_BOTH,
} from '../lib/rows';
import type { ExpandDir, Gap, Rows } from '../lib/rows';
import type { SideInfo } from '../lib/engine';
import { inlineDiff } from '../lib/inline';
import type { InlineMode, InlineResult, Segment } from '../lib/inline';
import {
  DISPLAY_MAX_CHARS, blockEnd, computeLengths, offsetOf, stepIndex, visibleWindow, wrapOffsets,
} from '../lib/layout';
import type { ViewMode, Window } from '../lib/layout';
import { fmt } from '../lib/format';

const OVERSCAN = 30;
const INLINE_CACHE_MAX = 4000;

export interface ViewModel {
  mode: ViewMode;
  entries: Rows;
  items: Int32Array;
  gaps: Gap[];
  changeStarts: Int32Array;
  left: SideInfo;
  right: SideInfo;
  inlineMode: InlineMode;
  ignoreCase: boolean;
  strictEol: boolean;
  wrap: boolean;
}

export interface DiffViewerHandle {
  /** dir = +1 next, -1 previous. Returns the index of the change in changeStarts, or -1. */
  step(dir: 1 | -1): number;
}

interface Props {
  model: ViewModel;
  nameLeft: string;
  nameRight: string;
  onExpand: (gap: number, dir: ExpandDir) => void;
  /** Called once the rows of a new model are in the DOM. */
  onRendered?: (model: ViewModel) => void;
  ref?: Ref<DiffViewerHandle>;
}

// Inline highlights per model, outside React state (a bounded cache).
const inlineCaches = new WeakMap<ViewModel, Map<string, InlineResult | null>>();
function inlineFor(m: ViewModel, L: number, R: number): InlineResult | null {
  let cache = inlineCaches.get(m);
  if (!cache) {
    cache = new Map();
    inlineCaches.set(m, cache);
  }
  const key = `${L}|${R}`;
  let v = cache.get(key);
  if (v === undefined) {
    v = inlineDiff(m.left.display[L]!, m.right.display[R]!, m.inlineMode, m.ignoreCase);
    if (cache.size >= INLINE_CACHE_MAX) cache.clear();
    cache.set(key, v);
  }
  return v;
}

function markers(m: ViewModel, side: SideInfo, idx: number): string[] {
  const out: string[] = [];
  if (!m.strictEol || idx < 0) return out;
  if (side.cr[idx]) out.push('␍');
  if (idx === side.lineCount - 1 && !side.finalNewline) out.push(' ⊘ no newline at end');
  return out;
}

function Text({ text, segs, side, marks }: { text: string; segs: Segment[] | null | undefined; side: 'l' | 'r'; marks: string[] }) {
  let body: ReactNode;
  if (text.length > DISPLAY_MAX_CHARS) {
    body = (
      <>
        {text.slice(0, DISPLAY_MAX_CHARS)}
        <span className="eol">{` … line cut in view (${fmt.format(text.length)} chars)`}</span>
      </>
    );
  } else if (segs) {
    body = segs.map(([t, changed], k) => (changed ? <mark key={k} className={side === 'l' ? 'hl-del' : 'hl-add'}>{t}</mark> : t));
  } else {
    body = text;
  }
  return (
    <span className="c">
      {body}
      {marks.map((mk, k) => <span key={`m${k}`} className="eol">{mk}</span>)}
    </span>
  );
}

const IGNORED_TITLE = 'Left out of the comparison by your options';

function splitRow(m: ViewModel, p: number, i: number, cur: boolean): ReactNode {
  const t = m.entries.type[i]!;
  const L = m.entries.left[i]!;
  const R = m.entries.right[i]!;
  const lt = L >= 0 ? m.left.display[L]! : '';
  const rt = R >= 0 ? m.right.display[R]! : '';
  const segs = t === ROW_CHANGE ? inlineFor(m, L, R) : null;
  let lc = '';
  let rc = '';
  let soft = false;
  switch (t) {
    case ROW_EQUAL: soft = lt !== rt; break;
    case ROW_CHANGE: lc = 'del'; rc = 'add'; break;
    case ROW_DEL: lc = 'del'; rc = 'none'; break;
    case ROW_ADD: lc = 'none'; rc = 'add'; break;
    case ROW_IGN_LEFT: lc = 'ign'; rc = 'none'; break;
    case ROW_IGN_RIGHT: lc = 'none'; rc = 'ign'; break;
    case ROW_IGN_BOTH: lc = 'ign'; rc = 'ign'; break;
    default: break;
  }
  const title = lc === 'ign' || rc === 'ign'
    ? IGNORED_TITLE
    : soft ? 'Equal under your options (text differs only in ignored ways)' : undefined;
  const cls = `row${soft ? ' soft' : ''}${cur ? ' cur' : ''}`;
  return (
    <div className={cls} data-p={p} title={title}>
      <span className={`ln ${lc}`}>{L >= 0 ? L + 1 : ''}</span>
      <div className={`txt ${lc}`}>{L >= 0 && <Text text={lt} segs={segs?.left} side="l" marks={markers(m, m.left, L)} />}</div>
      <span className={`ln ${rc}`}>{R >= 0 ? R + 1 : ''}</span>
      <div className={`txt ${rc}`}>{R >= 0 && <Text text={rt} segs={segs?.right} side="r" marks={markers(m, m.right, R)} />}</div>
    </div>
  );
}

function unifiedRow(m: ViewModel, p: number, i: number, cur: boolean): ReactNode {
  const t = m.entries.type[i]!;
  const L = m.entries.left[i]!;
  const R = m.entries.right[i]!;
  let text: string;
  let mk = ' ';
  let cls = '';
  let segs: Segment[] | null | undefined = null;
  let marks: string[] = [];
  if (t === ROW_DEL) {
    text = m.left.display[L]!;
    mk = '−';
    cls = 'del';
    if (R >= 0) segs = inlineFor(m, L, R)?.left;
    marks = markers(m, m.left, L);
  } else if (t === ROW_ADD) {
    text = m.right.display[R]!;
    mk = '+';
    cls = 'add';
    if (L >= 0) segs = inlineFor(m, L, R)?.right;
    marks = markers(m, m.right, R);
  } else if (t === ROW_IGN_RIGHT) {
    text = m.right.display[R]!;
    mk = '·';
    cls = 'ign';
  } else {
    text = m.left.display[L]!;
    if (t === ROW_EQUAL) marks = markers(m, m.left, L);
    if (t === ROW_IGN_LEFT || t === ROW_IGN_BOTH) {
      mk = '·';
      cls = 'ign';
    }
  }
  const showOld = t === ROW_DEL || t === ROW_EQUAL || t === ROW_IGN_LEFT || t === ROW_IGN_BOTH;
  const showNew = t === ROW_ADD || t === ROW_EQUAL || t === ROW_IGN_RIGHT || t === ROW_IGN_BOTH;
  const rowCls = `row${cls ? ` u-${cls}` : ''}${cur ? ' cur' : ''}`;
  return (
    <div className={rowCls} data-p={p} title={cls === 'ign' ? IGNORED_TITLE : undefined}>
      <span className="ln">{showOld && L >= 0 ? L + 1 : ''}</span>
      <span className="ln">{showNew && R >= 0 ? R + 1 : ''}</span>
      <span className="mk">{mk}</span>
      <div className={`txt ${cls}`}><Text text={text} segs={segs} side={t === ROW_ADD ? 'r' : 'l'} marks={marks} /></div>
    </div>
  );
}

function GapRow({ gap, g, p, onExpand }: { gap: Gap; g: number; p: number; onExpand: (g: number, dir: ExpandDir) => void }) {
  const hidden = gap.hideEnd - gap.hideStart;
  return (
    <div className="row gap" data-p={p}>
      <span className="gap-label">{`⋯ ${fmt.format(hidden)} unchanged line${hidden === 1 ? '' : 's'} hidden`}</span>
      {hidden > 20 && (
        <button type="button" className="gap-btn" aria-label="Show the first 20 hidden lines" onClick={() => onExpand(g, 'top')}>↓ 20</button>
      )}
      <button type="button" className="gap-btn" aria-label={`Show all ${hidden} hidden lines`} onClick={() => onExpand(g, 'all')}>Show all</button>
      {hidden > 20 && (
        <button type="button" className="gap-btn" aria-label="Show the last 20 hidden lines" onClick={() => onExpand(g, 'bottom')}>↑ 20</button>
      )}
    </div>
  );
}

interface RowProps {
  model: ViewModel;
  p: number;
  cur: boolean;
  onExpand: (g: number, dir: ExpandDir) => void;
}

const Row = memo(function Row({ model, p, cur, onExpand }: RowProps) {
  const i = model.items[p]!;
  if (i < 0) {
    const g = -i - 1;
    return <GapRow gap={model.gaps[g]!} g={g} p={p} onExpand={onExpand} />;
  }
  return model.mode === 'split' ? splitRow(model, p, i, cur) : unifiedRow(model, p, i, cur);
});

interface Layout {
  model: ViewModel | null;
  offsets: Float64Array | null;
  maxSx: number;
  charW: number;
  sx: number;
  width: number;
  height: number;
}

const EMPTY_WINDOW: Window = { first: 0, last: -1, padTop: 0, padBottom: 0 };

export function DiffViewer({ model, nameLeft, nameRight, onExpand, onRendered, ref }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<Array<HTMLDivElement | null>>([null, null]);
  const lay = useRef<Layout>({ model: null, offsets: null, maxSx: 0, charW: 7.2, sx: 0, width: 0, height: 0 });
  const raf = useRef(0);
  const renderedFor = useRef<ViewModel | null>(null);

  const [win, setWin] = useState<Window>(EMPTY_WINDOW);
  const [cur, setCur] = useState<{ start: number; end: number; model: ViewModel | null }>({ start: -1, end: -1, model: null });
  const [contentW, setContentW] = useState(0);
  const [noHscroll, setNoHscroll] = useState(true);

  const lengths = useMemo(
    () => computeLengths(model.mode, model.entries, model.items, model.left.display, model.right.display),
    [model],
  );

  const setSx = useCallback((x: number, from?: HTMLDivElement) => {
    const L = lay.current;
    const v = Math.max(0, Math.min(L.maxSx, x));
    L.sx = v;
    rootRef.current?.style.setProperty('--sx', `${-v}px`);
    for (const bar of barRefs.current) {
      if (bar && bar !== from && Math.abs(bar.scrollLeft - v) > 0.5) bar.scrollLeft = v;
    }
  }, []);

  /** Recompute the visible window from the scroll position. */
  const update = useCallback(() => {
    const sc = scrollerRef.current;
    const L = lay.current;
    if (!sc || !L.model) return;
    const over = L.model.wrap ? OVERSCAN * 2 : OVERSCAN;
    // Before the first rows are in, the scroller is only its min-height tall;
    // size the window for the whole viewport so no rows pop in a frame later.
    const vh = Math.max(sc.clientHeight, typeof window !== 'undefined' ? window.innerHeight : 0) || 600;
    const next = visibleWindow(L.offsets, L.model.items.length, sc.scrollTop, vh, over);
    setWin((w) => (w.first === next.first && w.last === next.last && w.padTop === next.padTop && w.padBottom === next.padBottom ? w : next));
  }, []);

  const textColumnWidth = useCallback((): number => {
    const cell = innerRef.current?.querySelector<HTMLElement>('.vbody .txt');
    if (cell) return cell.clientWidth;
    const w = scrollerRef.current?.clientWidth ?? 800;
    return lay.current.model?.mode === 'split' ? w / 2 - 60 : w - 110;
  }, []);

  /** Row heights (wrap), horizontal extent; then the window. */
  const layout = useCallback(() => {
    const L = lay.current;
    const m = L.model;
    if (!m) return;
    if (m.wrap) {
      const cols = Math.max(8, Math.floor((textColumnWidth() - 12) / L.charW));
      L.offsets = wrapOffsets(lengths, cols);
    } else {
      L.offsets = null;
    }
    const cw = Math.ceil(lengths.maxChars * L.charW + 24);
    L.maxSx = Math.max(0, cw - textColumnWidth());
    setContentW(cw);
    setNoHscroll(L.maxSx <= 0 || m.wrap);
    setSx(L.sx);
    update();
  }, [lengths, setSx, textColumnWidth, update]);

  // A new model: measure, lay out, reset or keep the scroll position.
  useLayoutEffect(() => {
    const L = lay.current;
    const sc = scrollerRef.current;
    const root = rootRef.current;
    if (!sc || !root) return;
    const prevTop = sc.scrollTop;
    // Same rows with other view options (highlight, collapse, context, wrap,
    // expand): keep the scroll position. New result or other view mode: top.
    const keepScroll = L.model !== null && L.model.entries === model.entries;
    L.model = model;
    const maxLine = Math.max(model.left.lineCount, model.right.lineCount, 1);
    root.style.setProperty('--gut-ch', String(String(maxLine).length));
    const probe = document.createElement('span');
    probe.className = 'probe';
    probe.textContent = 'M'.repeat(100);
    innerRef.current?.append(probe);
    const w = probe.getBoundingClientRect().width / 100;
    probe.remove();
    if (w > 0) L.charW = w;
    layout();
    if (!keepScroll) setSx(0);
    sc.scrollTop = keepScroll ? prevTop : 0;
    update();
  }, [model, layout, setSx, update]);

  // Rows for this model are in the DOM: tell the page (timing), and in wrap
  // mode re-measure with the real text column width once.
  useLayoutEffect(() => {
    if (renderedFor.current === model || win.last < win.first) return;
    renderedFor.current = model;
    if (model.wrap) layout();
    onRendered?.(model);
  }, [model, win, layout, onRendered]);

  // Scroll, wheel (shared horizontal offset), resize.
  useEffect(() => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const onScroll = () => {
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        update();
      });
    };
    const onWheel = (e: WheelEvent) => {
      const m = lay.current.model;
      if (!m || m.wrap) return;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (dx && Math.abs(dx) >= Math.abs(e.shiftKey ? 0 : e.deltaY)) {
        e.preventDefault();
        setSx(lay.current.sx + dx);
      }
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    sc.addEventListener('wheel', onWheel, { passive: false });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        const L = lay.current;
        const w = sc.clientWidth;
        const h = sc.clientHeight;
        if (w !== L.width) {
          L.width = w;
          L.height = h;
          layout();
        } else if (h !== L.height) {
          L.height = h;
          update();
        }
      });
      ro.observe(sc);
    }
    return () => {
      sc.removeEventListener('scroll', onScroll);
      sc.removeEventListener('wheel', onWheel);
      ro?.disconnect();
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [layout, setSx, update]);

  useImperativeHandle(ref, () => ({
    step(dir: 1 | -1): number {
      const sc = scrollerRef.current;
      const L = lay.current;
      const m = L.model;
      if (!sc || !m) return -1;
      const vh = sc.clientHeight || 600;
      const curStart = cur.model === m ? cur.start : -1;
      const idx = stepIndex(m.changeStarts, curStart, sc.scrollTop, vh, dir, (p) => offsetOf(L.offsets, p));
      if (idx < 0) return -1;
      const start = m.changeStarts[idx]!;
      setCur({ start, end: blockEnd(m.items, m.entries.type, start), model: m });
      sc.scrollTop = Math.max(0, offsetOf(L.offsets, start) - vh / 3);
      update();
      return idx;
    },
  }), [cur, update]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (model.wrap) return;
    const step = lay.current.charW * 8;
    if (e.key === 'ArrowRight') {
      setSx(lay.current.sx + step);
      e.preventDefault();
    }
    if (e.key === 'ArrowLeft') {
      setSx(lay.current.sx - step);
      e.preventDefault();
    }
  };

  const n = model.items.length;
  const curStart = cur.model === model ? cur.start : -1;
  const curEnd = cur.model === model ? cur.end : -1;
  const rows: ReactNode[] = [];
  if (n === 0) {
    rows.push(<div key="empty" className="row empty-note">Both sides are empty.</div>);
  } else {
    const last = Math.min(win.last, n - 1);
    for (let p = win.first; p <= last; p++) {
      rows.push(<Row key={p} model={model} p={p} cur={p >= curStart && p <= curEnd} onExpand={onExpand} />);
    }
  }

  const cls = `viewer mode-${model.mode}${model.wrap ? ' wrap' : ''}${noHscroll ? ' no-hscroll' : ''}`;
  return (
    <div className={cls} ref={rootRef}>
      <div className="viewer-head">
        <span className="vh-name">{nameLeft}</span>
        <span className="vh-name">{nameRight}</span>
      </div>
      <div
        className="vscroll"
        ref={scrollerRef}
        tabIndex={0}
        role="region"
        aria-label="Diff lines; use n and p to jump between changes"
        onKeyDown={onKeyDown}
      >
        <div className="vinner" ref={innerRef}>
          <div className="pad" style={{ height: n ? win.padTop : 0 }} />
          <div className="vbody">{rows}</div>
          <div className="pad" style={{ height: n ? win.padBottom : 0 }} />
        </div>
      </div>
      <div className="hbars">
        {[0, 1].map((k) => (
          <div
            key={k}
            className={k ? 'hbar hbar-right' : 'hbar'}
            aria-hidden="true"
            ref={(el) => {
              barRefs.current[k] = el;
            }}
            onScroll={(e) => setSx(e.currentTarget.scrollLeft, e.currentTarget)}
          >
            <div style={{ width: contentW }} />
          </div>
        ))}
      </div>
    </div>
  );
}

