import type { KeyboardEvent } from 'react';
import type { BoolOption, CompareOptions } from '../lib/normalize';
import type { InlineMode } from '../lib/inline';
import type { ViewMode } from '../lib/layout';
import { countActiveOptions } from '../lib/format';

export interface ViewSettings {
  mode: ViewMode;
  inlineMode: InlineMode;
  collapse: boolean;
  /** Raw text of the context field (clamped to 0..999 when used). */
  context: string;
  wrap: boolean;
}

export const TIMEOUTS = [5, 20, 60] as const;

interface OptionDef {
  key: BoolOption;
  id: string;
  label: string;
}

const GROUPS: Array<{ legend: string; options: OptionDef[] }> = [
  {
    legend: 'Text',
    options: [
      { key: 'ignoreCase', id: 'opt-case', label: 'Ignore case' },
      { key: 'unicodeNfc', id: 'opt-nfc', label: 'Unicode normalize (NFC)' },
      { key: 'smartQuotes', id: 'opt-quotes', label: 'Smart quotes = plain quotes' },
    ],
  },
  {
    legend: 'Whitespace',
    options: [
      { key: 'ignoreAllWhitespace', id: 'opt-ws-all', label: 'Ignore all whitespace' },
      { key: 'trimWhitespace', id: 'opt-ws-trim', label: 'Ignore leading/trailing whitespace' },
      { key: 'collapseWhitespace', id: 'opt-ws-collapse', label: 'Collapse internal whitespace' },
      { key: 'ignoreBlankLines', id: 'opt-blank', label: 'Ignore blank lines' },
      { key: 'ignoreLineEndings', id: 'opt-eol', label: 'Ignore line endings (CRLF / LF)' },
    ],
  },
  {
    legend: 'Lines',
    options: [
      { key: 'sortLines', id: 'opt-sort', label: 'Sort lines' },
      { key: 'uniqueLines', id: 'opt-unique', label: 'Remove duplicate lines' },
    ],
  },
];

function Check({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" id={id} checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

interface Props {
  busy: boolean;
  view: ViewSettings;
  options: CompareOptions;
  regexError: string;
  timeoutS: number;
  onCompare: () => void;
  onView: (patch: Partial<ViewSettings>) => void;
  onOption: (key: BoolOption, value: boolean) => void;
  onRegexInput: (value: string) => void;
  onRegexCommit: () => void;
  onRegexEnter: () => void;
  onTimeout: (seconds: number) => void;
}

export function Controls(p: Props) {
  const active = countActiveOptions(p.options);
  const onRegexKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      p.onRegexEnter();
    }
  };
  return (
    <section className="controls" aria-label="Compare settings">
      <div className="control-row">
        <button type="button" className="btn primary" id="compare" title="Compare (Ctrl+Enter)" disabled={p.busy} onClick={p.onCompare}>
          Compare
        </button>
        <fieldset className="segmented">
          <legend className="sr-only">View</legend>
          <input type="radio" name="view" id="view-split" value="split" checked={p.view.mode === 'split'} onChange={() => p.onView({ mode: 'split' })} />
          <label htmlFor="view-split">Side by side</label>
          <input type="radio" name="view" id="view-unified" value="unified" checked={p.view.mode === 'unified'} onChange={() => p.onView({ mode: 'unified' })} />
          <label htmlFor="view-unified">Unified</label>
        </fieldset>
        <label className="field">
          Highlight
          <select id="opt-inline" value={p.view.inlineMode} onChange={(e) => p.onView({ inlineMode: e.target.value as InlineMode })}>
            <option value="words">Words</option>
            <option value="chars">Characters</option>
            <option value="off">Off</option>
          </select>
        </label>
        <Check id="opt-collapse" label="Collapse unchanged" checked={p.view.collapse} onChange={(v) => p.onView({ collapse: v })} />
        <label className="field">
          Context
          <input
            type="number"
            id="opt-context"
            min={0}
            max={999}
            inputMode="numeric"
            autoComplete="off"
            value={p.view.context}
            onChange={(e) => p.onView({ context: e.target.value })}
          />
        </label>
        <Check id="opt-wrap" label="Wrap lines" checked={p.view.wrap} onChange={(v) => p.onView({ wrap: v })} />
      </div>

      <details className="options">
        <summary>
          Comparison options <span id="opt-count" className="muted">{active ? `(${active} on)` : ''}</span>
        </summary>
        <div className="option-grid">
          {GROUPS.map((g) => (
            <fieldset key={g.legend}>
              <legend>{g.legend}</legend>
              {g.options.map((o) => (
                <Check key={o.key} id={o.id} label={o.label} checked={p.options[o.key]} onChange={(v) => p.onOption(o.key, v)} />
              ))}
              {g.legend === 'Lines' && (
                <>
                  <label className="field stack" htmlFor="opt-regex">
                    Ignore lines matching regex
                    <input
                      type="text"
                      id="opt-regex"
                      placeholder="e.g. ^\s*// or /^timestamp=/i"
                      autoComplete="off"
                      spellCheck={false}
                      aria-describedby="regex-error"
                      aria-invalid={p.regexError ? 'true' : 'false'}
                      value={p.options.ignoreRegex}
                      onChange={(e) => p.onRegexInput(e.target.value)}
                      onBlur={p.onRegexCommit}
                      onKeyDown={onRegexKey}
                    />
                  </label>
                  <span className="field-error" id="regex-error" aria-live="polite">{p.regexError}</span>
                </>
              )}
            </fieldset>
          ))}
          <fieldset>
            <legend>Format and limits</legend>
            <Check id="opt-json" label="JSON mode (sort keys, ignore formatting)" checked={p.options.jsonMode} onChange={(v) => p.onOption('jsonMode', v)} />
            <label className="field">
              Give up after
              <select id="opt-timeout" value={String(p.timeoutS)} onChange={(e) => p.onTimeout(Number(e.target.value))}>
                {TIMEOUTS.map((s) => <option key={s} value={String(s)}>{`${s} s`}</option>)}
              </select>
            </label>
          </fieldset>
        </div>
      </details>
    </section>
  );
}
