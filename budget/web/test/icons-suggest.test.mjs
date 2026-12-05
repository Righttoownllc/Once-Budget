// Suggested category icons: the car rule matched "car" inside "Card", so "Card payoff" or
// "Credit card" got 🚗 instead of 💳. The car rule now skips "card"; real car names keep 🚗/🚙.
// Run from budget/web: node --test test/
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const esbuild = new URL('../node_modules/esbuild/lib/main.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.jsx')) {
    const { transformSync } = (await import(${JSON.stringify(esbuild)})).default;
    const { readFileSync } = await import('node:fs');
    const code = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'jsx', jsx: 'automatic', jsxImportSource: 'preact', format: 'esm' }).code;
    return { format: 'module', source: code, shortCircuit: true };
  }
  return next(url, ctx);
}`));

const { suggestIcon } = await import('../src/icons.jsx');

test('card names get the card icon, not the car', () => {
  for (const name of ['Card payoff', 'Credit card', 'Store card']) assert.equal(suggestIcon(name), '💳', name);
});

test('car names keep their icons', () => {
  assert.equal(suggestIcon('Car'), '🚗');
  assert.equal(suggestIcon('Car wash'), '🚗');
  assert.equal(suggestIcon('Carpool'), '🚗');
  assert.equal(suggestIcon('Auto'), '🚗');
  assert.equal(suggestIcon('Car payment'), '🚙');
  assert.equal(suggestIcon('Car loan'), '🚙');
});
