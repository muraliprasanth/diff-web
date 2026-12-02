// Server-side render smoke test: the page renders without a browser and shows
// the footer, the inputs and the controls (no effects run here).
import { test, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { App } from '../src/App';
import { createStore } from '../src/store';

(globalThis as Record<string, unknown>).__APP_VERSION__ = '1.0.0';

test('App renders the inputs, controls and footer', () => {
  const html = renderToString(<App />);
  expect(html).toContain('id="text-left"');
  expect(html).toContain('id="text-right"');
  expect(html).toContain('id="compare"');
  expect(html).toContain('Comparison options');
  expect(html).toContain('Runs entirely in your browser. Nothing is uploaded or stored.');
  expect(html).toContain('https://merge-pdf-local.pages.dev');
  expect(html).toContain('https://json-md-view.pages.dev');
  expect(html).not.toContain('id="result"');
  expect(html).toMatch(/autoComplete="off"|autocomplete="off"/);
});

test('store notifies subscribers only on change', () => {
  const s = createStore(1);
  let calls = 0;
  const off = s.subscribe(() => calls++);
  s.set(1);
  s.set(2);
  expect([s.get(), calls]).toEqual([2, 1]);
  off();
  s.set(3);
  expect(calls).toBe(1);
});
