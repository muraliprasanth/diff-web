import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, Ref } from 'react';
import { fmt, sizeLabel } from '../lib/format';

export type Side = 'left' | 'right';

export interface SideMeta {
  name: string;
  size: number;
  encoding: string;
  pages: number;
  kind: string;
  edited: boolean;
  note: string;
  /** Too large for the text box: the text lives only in memory. */
  big: boolean;
  lines: number;
}

export function blankMeta(): SideMeta {
  return { name: '', size: 0, encoding: '', pages: 0, kind: '', edited: false, note: '', big: false, lines: 0 };
}

const PLACEHOLDER = 'Paste text, or drop a file here (text, code, JSON, PDF, DOCX)';

interface Props {
  side: Side;
  meta: SideMeta;
  textareaRef: Ref<HTMLTextAreaElement>;
  onFile: (side: Side, file: File) => void;
  onFiles: (files: File[]) => void;
  onDropText: (side: Side, text: string) => void;
  onInput: (side: Side) => void;
  onClear: (side: Side) => void;
}

export function SidePanel({ side, meta, textareaRef, onFile, onFiles, onDropText, onInput, onClear }: Props) {
  const [drag, setDrag] = useState(false);
  const depth = useRef(0);
  const title = side === 'left' ? 'Original' : 'Changed';
  const ids = { label: `lbl-${side}`, file: `file-${side}`, open: `open-${side}`, text: `text-${side}`, info: `info-${side}` };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) onFile(side, f);
  };
  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    depth.current++;
    setDrag(true);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    depth.current = Math.max(0, depth.current - 1);
    if (!depth.current) setDrag(false);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    depth.current = 0;
    setDrag(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length >= 2) onFiles(files);
    else if (files.length === 1) onFile(side, files[0]!);
    else {
      const t = e.dataTransfer.getData('text/plain');
      if (t) onDropText(side, t);
    }
  };

  const parts: string[] = [];
  if (meta.name) {
    parts.push(sizeLabel(meta.size), `${fmt.format(meta.lines)} lines`);
    if (meta.pages) parts.push(`${meta.pages} page${meta.pages === 1 ? '' : 's'}`);
    if (meta.encoding) parts.push(meta.encoding);
    if (meta.edited) parts.push('edited');
  }
  const placeholder = meta.big
    ? `${meta.name || 'Input'} is loaded (${sizeLabel(meta.size)}). It is too large to edit here; it stays out of the page for speed. Use Clear to type instead.`
    : PLACEHOLDER;

  return (
    <div
      className={`side${drag ? ' drag' : ''}`}
      id={`side-${side}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="side-head">
        <h2 id={ids.label}>
          {title} <span className="muted">({side})</span>
        </h2>
        <div className="side-actions">
          <input type="file" id={ids.file} className="file-input" aria-labelledby={ids.open} onChange={onChange} />
          <label htmlFor={ids.file} className="btn" id={ids.open}>Open file…</label>
          <button type="button" className="btn" onClick={() => onClear(side)}>Clear</button>
        </div>
      </div>
      {meta.name && (
        <p className="file-info" id={ids.info}>
          <strong>{meta.name}</strong>
          {` · ${parts.join(' · ')}`}
          {meta.note && <span className="warn">{` · ${meta.note}`}</span>}
        </p>
      )}
      <textarea
        id={ids.text}
        ref={textareaRef}
        className={meta.big ? 'big' : undefined}
        readOnly={meta.big}
        aria-labelledby={ids.label}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        wrap="off"
        placeholder={placeholder}
        onInput={() => onInput(side)}
      />
      <div className="drop-hint" aria-hidden="true">{`Drop to load on the ${side}`}</div>
    </div>
  );
}
