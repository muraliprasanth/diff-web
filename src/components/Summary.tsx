import type { CompareReply } from '../lib/protocol';
import type { CompareOptions } from '../lib/normalize';
import { eolName, fmt, fmtMs, similarityLabel } from '../lib/format';

function Chip({ cls, label, value, title }: { cls: string; label: string; value: string; title?: string }) {
  return (
    <span className={`chip ${cls}`} title={title}>
      <b>{value}</b>
      {label ? ` ${label}` : ''}
    </span>
  );
}

export interface SummaryTiming {
  workerMs: number;
  renderMs: number;
}

export function Summary({ reply, options, timing }: { reply: CompareReply; options: CompareOptions; timing: SummaryTiming | null }) {
  const s = reply.stats;
  const le = eolName(reply.left.eol);
  const re = eolName(reply.right.eol);
  const t = reply.timings;
  return (
    <div className="summary">
      <Chip cls="add" label="added" value={fmt.format(s.added)} />
      <Chip cls="del" label="removed" value={fmt.format(s.deleted)} />
      <Chip cls="chg" label="changed" value={fmt.format(s.changed)} />
      <Chip cls="eq" label="unchanged" value={fmt.format(s.equal)} />
      <Chip cls="sim" label="similar" value={similarityLabel(s.similarity)} title="Unchanged lines × 2 ÷ compared lines on both sides" />
      {(s.ignoredLeft > 0 || s.ignoredRight > 0) && (
        <Chip
          cls="ign"
          label="ignored (left / right)"
          value={`${fmt.format(s.ignoredLeft)} / ${fmt.format(s.ignoredRight)}`}
          title="Lines left out by blank-line, regex or duplicate options"
        />
      )}
      {le !== re && le !== 'none' && re !== 'none' && (
        <Chip cls="note" label={options.ignoreLineEndings ? '(ignored)' : '(compared)'} value={`Line endings ${le} vs ${re}`} />
      )}
      {options.sortLines && <Chip cls="note" label="" value="Sorted: line numbers are original positions" />}
      {options.jsonMode && <Chip cls="note" label="" value="JSON mode: canonical text, own line numbers" />}
      <span className="timing">
        {`normalize ${fmtMs(t.normalizeMs)} · diff ${fmtMs(t.diffMs)} · rows ${fmtMs(t.rowsMs)}`}
        {timing ? ` · worker round trip ${fmtMs(timing.workerMs)} · render ${fmtMs(timing.renderMs)}` : ''}
      </span>
    </div>
  );
}
