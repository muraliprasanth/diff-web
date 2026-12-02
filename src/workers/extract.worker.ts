// Extraction worker (module): decode text files and pull raw text out of DOCX.
// mammoth is loaded only when the first DOCX arrives.
import { decodeText, docxLines, isZip } from '../lib/decode';
import type { ExtractReply, ExtractRequest } from '../lib/protocol';


// The worker scope, typed the same under the WebWorker and DOM libs (the tests import this file).
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ExtractRequest>) => void) | null;
};
interface MammothResult {
  value: string;
  messages?: Array<{ type: string; message?: string }>;
}
interface Mammoth {
  extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>;
}

let mammothPromise: Promise<Mammoth> | null = null;
function loadMammoth(): Promise<Mammoth> {
  if (!mammothPromise) {
    mammothPromise = import('mammoth/mammoth.browser.min.js').then((mod: unknown) => {
      const m = mod as { default?: Mammoth } & Partial<Mammoth>;
      return (m.default && typeof m.default.extractRawText === 'function' ? m.default : (m as Mammoth));
    });
  }
  return mammothPromise;
}

function post(msg: ExtractReply): void {
  scope.postMessage(msg);
}

scope.onmessage = async (e: MessageEvent<ExtractRequest>) => {
  const { id, file, kind } = e.data;
  try {
    post({ type: 'progress', id, stage: 'read' });
    const buf = await file.arrayBuffer();
    if (kind === 'docx') {
      if (!isZip(new Uint8Array(buf, 0, Math.min(8, buf.byteLength)))) throw new Error('Not a valid .docx file (it is not a ZIP package)');
      const mammoth = await loadMammoth();
      post({ type: 'progress', id, stage: 'docx' });
      const result = await mammoth.extractRawText({ arrayBuffer: buf });
      const warnings = (result.messages || []).filter((x) => x.type === 'error').length;
      post({ type: 'done', id, text: docxLines(result.value), encoding: 'DOCX text', binary: false, warnings });
      return;
    }
    const r = decodeText(buf);
    post({ type: 'done', id, text: r.text, encoding: r.encoding, binary: r.binary });
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
