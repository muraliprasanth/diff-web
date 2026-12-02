// PDF text extraction with pdf.js. Parsing runs in pdf.js's own worker
// (bundled pdf.worker.min.mjs); this module only collects text page by page.
// pdf.js is loaded on the first PDF only.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { pageText } from './lib/decode';
import type { PdfTextItem } from './lib/decode';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL(workerUrl, document.baseURI).href;
      return lib;
    });
  }
  return pdfjsPromise;
}

export interface PdfText {
  text: string;
  pages: number;
}

export async function extractPdfText(
  file: Blob,
  { onProgress, signal }: { onProgress?: (page: number, pages: number) => void; signal?: AbortSignal } = {},
): Promise<PdfText> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    cMapUrl: new URL('cmaps/', document.baseURI).href,
    cMapPacked: true,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: false,
  });
  const abort = () => {
    void task.destroy();
  };
  if (signal) signal.addEventListener('abort', abort, { once: true });
  try {
    const doc = await task.promise;
    const pages = doc.numPages;
    const parts: string[] = [];
    for (let p = 1; p <= pages; p++) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      parts.push(pageText(content.items as PdfTextItem[]));
      page.cleanup();
      if (onProgress) onProgress(p, pages);
    }
    await doc.destroy();
    return { text: parts.join(''), pages };
  } catch (err) {
    if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException') throw new Error('This PDF is password-protected; it cannot be read here.', { cause: err });
    if (name === 'InvalidPDFException') throw new Error('This file is not a valid PDF.', { cause: err });
    throw err;
  } finally {
    if (signal) signal.removeEventListener('abort', abort);
  }
}
