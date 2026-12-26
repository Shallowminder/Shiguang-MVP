// Reproduce the original unbounded 1.6s polling on baseline main (0d47a0f).
// Synthetic data only; run against an unmodified checkout.
const { chromium } = require(process.env.SG01_PLAYWRIGHT || '/tmp/sg01-tools/node_modules/playwright-core');
const BASE = 'http://127.0.0.1:3000';
const CTRL = 'http://127.0.0.1:8000/__control';
const EXEC = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
async function control(state) {
  const r = await fetch(CTRL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reset', state }) });
  return r.json();
}
async function snapshot() { return (await fetch(CTRL)).json(); }
(async () => {
  for (const pendingKind of ['record', 'attachment']) {
    await control({ detailMode: 'persistent-pending', pendingKind });
    const b = await chromium.launch({ executablePath: EXEC, headless: true });
    const p = await b.newPage();
    await p.goto(BASE, { waitUntil: 'domcontentloaded' });
    await p.locator('.recent-list button').first().waitFor({ timeout: 15000 });
    await p.locator('.recent-list button').first().click();
    await p.locator('dialog.entry-detail').waitFor({ timeout: 10000 });
    await p.waitForTimeout(9000);
    const snap = await snapshot();
    const intervals = snap.getTimes.slice(1).map((t, i) => Number((t - snap.getTimes[i]).toFixed(1)));
    console.log(pendingKind, JSON.stringify({ getCount: snap.getCount, intervals, retryCount: snap.retryCount }));
    await b.close();
  }
})();
