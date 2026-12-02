// Guard against performance regressions with a mid-size input (about 2.5 MB per side).
import { test, expect } from 'vitest';
import { compareTexts, makePatch } from '../src/lib/engine';

test('60k lines with 200 scattered edits diff in well under the limits', () => {
  const words = 'alpha beta gamma delta epsilon zeta eta theta iota kappa'.split(' ');
  const lines = Array.from({ length: 60000 }, (_, i) => `${String(i).padStart(7, '0')} ${words[i % 10]} ${words[(i * 7) % 10]} ${'x'.repeat(i % 23)}`);
  const changed = lines.slice();
  for (let k = 0; k < 200; k++) {
    const j = (k * 2971) % changed.length;
    if (k % 3 === 0) changed[j] += ' changed';
    else if (k % 3 === 1) changed.splice(j, 1);
    else changed.splice(j, 0, `inserted ${k}`);
  }
  const t0 = performance.now();
  const r = compareTexts(lines.join('\n'), changed.join('\n'), {});
  const ms = performance.now() - t0;
  expect(ms, `compare took ${ms.toFixed(0)} ms`).toBeLessThan(5000);
  expect(r.stats.changed + r.stats.added + r.stats.deleted > 0).toBe(true);
  const patch = makePatch(r.sides.A, r.sides.B, {}, {});
  expect(patch).toMatch(/^@@ /m);
});
