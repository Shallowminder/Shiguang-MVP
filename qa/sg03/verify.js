// Targeted SG-03 browser verification against synthetic Mock API.
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.SG03_PLAYWRIGHT || '/tmp/sg01-tools/node_modules/playwright-core');
const OUT = process.env.SG03_OUT || '/tmp/sg03-run';
const MODE = process.env.SG03_MODE || 'fixed';
const BASE = process.env.SG03_FRONT_URL || 'http://127.0.0.1:3000';
const API = 'http://127.0.0.1:8000';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const browserLogs = [];
const rid = (i) => (i + 1).toString(16).padStart(32, '0');
const expected = (owner, i, detail) => {
  const names = owner === 'owner-b'
    ? (i < 5 ? ['账号B标签' + i] : [])
    : i < 3 ? ['雨天', '散步']
    : i === 3 ? ['晴天'] : i === 4 ? ['晴雨'] : i === 5 ? []
    : i === 6 ? ['甲', '乙', '丙', '丁', '戊'] : [];
  return detail ? names : names.slice(0, 4).concat(names.length > 4 ? ['+' + (names.length - 4)] : []);
};
async function control(patch) {
  const r = await fetch(API + '/__control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  return r.json();
}
function attachLogs(page) {
  page.on('pageerror', (e) => browserLogs.push({ type: 'pageerror', text: String(e) }));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') browserLogs.push({ type: m.type(), text: m.text() }); });
  page.on('requestfailed', (r) => browserLogs.push({ type: 'requestfailed', url: r.url(), error: r.failure()?.errorText }));
  page.on('response', (r) => { if (r.status() >= 400) browserLogs.push({ type: 'http' + r.status(), url: r.url() }); });
}
async function rowLabels(page, idx) {
  const items = await page.locator('.record-row').nth(idx).locator('.row-labels span, .row-labels small').allTextContents();
  return items.map((s) => s.replace(/^#/, ''));
}
async function waitSettled(page, n) {
  await page.waitForFunction((count) => document.querySelectorAll('.record-row').length === count, n, { timeout: 20000 });
  await page.waitForTimeout(600);
}
async function main() {
  const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    attachLogs(page);
    const check = async (name, fn) => {
      try { results.push({ name, pass: true, detail: await fn() }); console.log('PASS', name); }
      catch (e) { results.push({ name, pass: false, detail: { error: String(e) } }); console.log('FAIL', name, String(e)); }
    };
    if (MODE === 'baseline') {
      await control({ total: 20, delayMs: 0, failNext: 0, meId: 'owner-a', reset: true });
      await page.goto(BASE + '/records', { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelectorAll('.record-row').length === 20, null, { timeout: 20000 });
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(1000);
      await check('baseline-20-record-detail-requests', async () => {
        const c = await (await fetch(API + '/__control')).json();
        return { archiveRequests: c.archive, batchTagRequests: c.batch, detailGetRequests: c.getDetail, details: c.getDetail };
      });
    } else {
      await control({ total: 20, delayMs: 0, failNext: 0, meId: 'owner-a', reset: true });
      await page.goto(BASE + '/records', { waitUntil: 'networkidle' });
      await waitSettled(page, 20);
      await check('batch-20-records-single-request', async () => {
        const c = await (await fetch(API + '/__control')).json();
        const rendered = [];
        for (let i = 0; i < 20; i++) rendered.push(await rowLabels(page, i));
        const want = Array.from({ length: 20 }, (_, i) => expected('owner-a', i, false));
        if (c.batch !== 1) throw Error('batch requests=' + c.batch);
        if (c.getDetail !== 0) throw Error('detail GET requests=' + c.getDetail);
        if (c.batchIds.length !== 20) throw Error('batch ids=' + c.batchIds.length);
        if (JSON.stringify(rendered) !== JSON.stringify(want)) throw Error('labels mismatch');
        return { archiveRequests: c.archive, batchTagRequests: c.batch, detailGetRequests: c.getDetail, batchIds: c.batchIds.length };
      });
      await check('labels-match-detail-after-dedup-rename-merge-delete', async () => {
        const out = {};
        for (const i of [0, 1, 2, 3, 4, 5, 6]) {
          const data = await page.evaluate(async (id) => (await fetch('/api/records/' + id)).json(), rid(i));
          const detailNames = [...new Set(data.marks.map((m) => m.name))];
          const shown = await rowLabels(page, i);
          const want = expected('owner-a', i, false);
          if (JSON.stringify(shown) !== JSON.stringify(want)) throw Error('row ' + i + ' shown=' + shown);
          if (JSON.stringify(detailNames) !== JSON.stringify(expected('owner-a', i, true))) throw Error('row ' + i + ' detail=' + detailNames);
          out[i] = { detail: detailNames, shown };
        }
        return out;
      });
      await check('empty-labels-no-chips', async () => {
        let empty = 0;
        for (let i = 7; i < 20; i++) {
          const cnt = await page.locator('.record-row').nth(i).locator('.row-labels').count();
          if (cnt === 0) empty++;
        }
        if (empty !== 13) throw Error('empty rows=' + empty);
        return { emptyRows: empty };
      });
      await check('slow-network-pagination-no-stale-data', async () => {
        await control({ total: 40, delayMs: 900, failNext: 0 });
        await page.reload({ waitUntil: 'networkidle' });
        await waitSettled(page, 30);
        await page.waitForTimeout(1200);
        await page.getByRole('button', { name: '下一页' }).click();
        await waitSettled(page, 10);
        await page.waitForTimeout(1500);
        const c = await (await fetch(API + '/__control')).json();
        const shown = [];
        for (let i = 0; i < 10; i++) shown.push(await rowLabels(page, i));
        if (c.batchIds.length !== 10 || c.batchIds[0] !== rid(30)) throw Error('stale batch ids=' + c.batchIds.slice(0, 2));
        if (shown.some((x) => x.some((v) => v.includes('雨天') || v.includes('散步')))) throw Error('stale page1 labels shown');
        return { batchIds: c.batchIds.length, firstId: c.batchIds[0], staleLabels: 0 };
      });
      await check('account-isolation', async () => {
        await control({ total: 20, delayMs: 0, failNext: 0, meId: 'owner-b' });
        await page.reload({ waitUntil: 'networkidle' });
        await waitSettled(page, 20);
        const shown = [];
        for (let i = 0; i < 6; i++) shown.push(await rowLabels(page, i));
        const want = Array.from({ length: 6 }, (_, i) => expected('owner-b', i, false));
        if (JSON.stringify(shown) !== JSON.stringify(want)) throw Error('owner-b labels=' + JSON.stringify(shown));
        const log = fs.readFileSync(path.join(OUT, 'log.txt'), 'utf8');
        if (!log.includes('POST /archive/tags owner=owner-b')) throw Error('batch not scoped to owner-b');
        return { ownerBFirstRow: shown[0], ownerALeaked: 0 };
      });
      await check('failure-identifiable-and-retry', async () => {
        await control({ total: 20, delayMs: 0, failNext: 1, meId: 'owner-a' });
        await page.reload({ waitUntil: 'networkidle' });
        await waitSettled(page, 20);
        const alert = page.locator('[role="alert"]').filter({ hasText: '标签加载失败' });
        if (!(await alert.count())) throw Error('failure alert missing');
        const alertText = (await alert.first().textContent() || '').trim();
        await alert.getByRole('button', { name: '重试标签' }).click();
        await page.waitForFunction(() => !document.body.textContent.includes('标签加载失败'), null, { timeout: 10000 });
        await page.waitForFunction(() => (document.querySelector('.row-labels')?.textContent || '').includes('雨天'), null, { timeout: 10000 });
        const c = await (await fetch(API + '/__control')).json();
        return { alertText, batchRequests: c.batch };
      });
      await check('existing-functions-and-explicit-detail', async () => {
        await control({ total: 20, delayMs: 0, failNext: 0, meId: 'owner-a', reset: true });
        await page.reload({ waitUntil: 'networkidle' });
        await waitSettled(page, 20);
        await page.getByRole('button', { name: '日历' }).click();
        await page.getByRole('button', { name: '时间轴' }).click();
        await page.getByLabel('搜索原文').fill('合成记录 5');
        await page.waitForTimeout(600);
        const before = (await (await fetch(API + '/__control')).json()).getDetail;
        await page.locator('.record-row .row').first().click();
        await page.waitForTimeout(500);
        const after = (await (await fetch(API + '/__control')).json()).getDetail;
        if (after - before < 1) throw Error('explicit detail GET delta=' + (after - before));
        return { calendarToggle: true, searchRows: await page.locator('.record-row').count(), explicitDetailGet: after - before };
      });
    }
    await page.close();
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(OUT, 'results-' + MODE + '.json'), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(OUT, 'browser-logs-' + MODE + '.json'), JSON.stringify(browserLogs, null, 2));
    const failed = results.filter((r) => r.pass !== true);
    console.log(`${MODE.toUpperCase()} total=${results.length} passed=${results.length - failed.length} failed=${failed.length}`);
    if (failed.length) process.exitCode = 1;
  }
}
main().catch((e) => { console.error(e); fs.writeFileSync(path.join(OUT, 'results-' + MODE + '.json'), JSON.stringify(results, null, 2)); process.exitCode = 1; });
