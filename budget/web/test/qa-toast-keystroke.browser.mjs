// QA repro (not part of `node --test`: it needs a built dist and Playwright's Chromium).
// A toast that appears while a text field has focus must not eat the next keystroke.
//
// Since the toast closes itself on any `input` event (Toast.jsx: document.addEventListener('input', field, true)),
// the first character typed after a toast appears is lost: the capture-phase listener closes the toast, App
// redraws before the field's own onInput runs, the controlled <input> is put back to its old value, and
// onInput then reads that old value. In a money field: typing 1 2 [toast appears] 5 0 gives "120", not "1250".
// At 84a0824 the same steps give "1250". Seen in headless Chromium and in the Android WebView (Chrome 124).
//
//   cd budget/web && npx vite build --outDir /tmp/qa-dist
//   PLAYWRIGHT=/path/to/node_modules/playwright node test/qa-toast-keystroke.browser.mjs /tmp/qa-dist
// Exit code 0 = the digit is kept; 1 = lost.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dir = resolve(process.argv[2] || 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer(async (req, rsp) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/') p = '/index.html';
  try { const b = await readFile(join(dir, normalize(p))); rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); rsp.end(b); } catch { rsp.writeHead(404); rsp.end(); }
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
// The Android shell's bridge, offline mode, nothing waiting (platform.js reads window.BudgetNative).
const STUB = `window.BudgetNative = { bridgeVersion: () => '16', getBudget: () => 'main', getCaptureBudget: () => 'main', getMode: () => 'local', haptic() {}, exit() {},
  call(id, method) { const v = method === 'captures.list' || method === 'captures.dismissed' || method === 'backup.autoList' ? [] : method === 'budgets.list' ? { active: 'main', list: [{ id: 'main', name: 'Demo budget', mode: 'local' }] } : method === 'server.get' ? {} : null; setTimeout(() => window.__nativeResolve(id, true, JSON.stringify(v)), 5); } };
  localStorage.setItem('budget.onboarded', '1');`;
const browser = await chromium.launch();
let value = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 426, height: 872 }, serviceWorkers: 'block' });
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${srv.address().port}/#/budget`);
  await page.waitForSelector('.fab');
  await page.waitForTimeout(7000);                      // past the first seconds, when a first-run badge notice may show
  await page.click('text=Dining Out');
  const field = page.locator('input[aria-label="Amount to add"]');
  await field.click();
  await page.keyboard.type('12', { delay: 50 });
  // Any toast: the app's own notice path (main.jsx toasts the text of a budget:limited event).
  await page.evaluate(() => dispatchEvent(new CustomEvent('budget:limited', { detail: 'Demo notice' })));
  await page.waitForSelector('.toast');
  await page.keyboard.type('50', { delay: 50 });
  await page.waitForTimeout(200);
  value = await field.inputValue();
} finally { await browser.close(); srv.close(); }
console.log(value === '1250' ? 'ok: typed 1250, field holds 1250' : `FAIL: typed 1250, field holds ${value}`);
process.exit(value === '1250' ? 0 : 1);
