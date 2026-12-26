// SG-07 isolated consent checks: synthetic mock API + production build + local Chrome.
// No real external model, no paid call, no private data.
const fs = require('fs');
const path = require('path');
const { chromium } = require('/tmp/sg01-tools/node_modules/playwright-core');

const OUT = process.env.SG07_OUT || '/tmp/sg07-run';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:3000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const WAV = (() => {
  const b = Buffer.alloc(44 + 800);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(800, 40);
  return b;
})();
const USER = 'qa_sg07_a';
const results = [];
const browserLogs = [];
async function scenario(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    if (detail && detail.ok === false) throw Error('assertion failed: ' + JSON.stringify(detail));
    results.push({ name, pass: true, detail: detail || {}, ms: Date.now() - t0 });
    console.log('PASS', name, JSON.stringify(detail || {}));
  } catch (e) {
    results.push({ name, pass: false, error: String(e && e.stack || e), ms: Date.now() - t0 });
    console.log('FAIL', name, String(e && e.message || e));
  }
}
const control = (body) =>
  fetch('http://127.0.0.1:8000/__control', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json());
const status = () => fetch('http://127.0.0.1:8000/__control').then((r) => r.json());
const postOpts = (body) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
  body: JSON.stringify(body),
});

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 844 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) browserLogs.push({ type: 'console.' + m.type(), text: m.text() });
  });
  page.on('pageerror', (e) => browserLogs.push({ type: 'pageerror', text: String(e) }));
  page.on('requestfailed', (r) => browserLogs.push({ type: 'requestfailed', url: r.url(), error: r.failure()?.errorText }));
  page.on('response', (r) => {
    if (r.status() >= 400)
      browserLogs.push({ type: 'http', status: r.status(), url: r.url() });
  });
  const btn = (s) => page.getByRole('button', { name: s, exact: true });
  const link = (s) => page.getByRole('link', { name: s, exact: true }).click();
  const body = () => page.getByLabel('记录正文');
  const date = () => page.getByLabel('记录日期');
  const dialog = () => page.locator('.consent-card');
  const shot = (n) => page.screenshot({ path: path.join(OUT, 'shot-' + n + '.png') }).catch(() => {});
  const api = (p, opts) => page.evaluate(([u, o]) => fetch('/api' + u, o).then((r) => r.json()), [p, opts]);
  const extCount = async () => (await status()).externalCalls.length;
  let lastId = '';

  async function login() {
    await page.getByRole('button', { name: '第一次来？创建账号', exact: true }).click();
    await page.locator('[name=name]').fill(USER);
    await page.locator('[name=password]').fill('only-test-sg07');
    await btn('注册并开始记录').click();
    await body().waitFor({ state: 'visible' });
  }
  async function compose(text, withImage = false) {
    await link('写下记录');
    await body().fill(text);
    await date().fill('2026-11-18');
    if (withImage) await page.locator('input[aria-label="图片文件"]').setInputFiles({ name: 'synth.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForTimeout(300);
    return body().inputValue();
  }
  async function saveExpectingDialog(choice) {
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
      (async () => {
        await btn('保存记录').click();
        await dialog().waitFor({ state: 'visible' });
        if (choice === 'confirm') await dialog().getByRole('button', { name: '确认发送', exact: true }).click();
        else await dialog().getByRole('button', { name: '取消', exact: true }).click();
      })(),
    ]);
    return (await resp.json()).id;
  }
  async function nav(section) {
    if (await btn('打开侧边栏').isVisible().catch(() => false)) await btn('打开侧边栏').click();
    await link(section);
  }

  try {
    await control({ reset: true, provider: 'mock' });
    await page.goto(BASE);
    await login();

    await scenario('S1 mock-mode-no-dialog', async () => {
      const text = '本地模式的一段合成记录，窗边读书。';
      await compose(text);
      const before = await extCount();
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        btn('保存记录').click(),
      ]);
      const id = (await resp.json()).id;
      const after = await extCount();
      await btn('关闭').click();
      const ok = !(await dialog().count()) && after === before && !!id;
      return { dialogShown: false, external: after - before, saved: !!id, ok };
    });

    await scenario('S2 confirm-send-one-external', async () => {
      await control({ provider: 'deepseek-sim' });
      const text = '# 外部分析的一段\n\n今天在 **窗边** 读书，还看了电影。#上海';
      const finalDraft = await compose(text, true);
      const before = await extCount();
      await btn('保存记录').click();
      await dialog().waitFor({ state: 'visible' });
      const card = (await dialog().textContent()) || '';
      await dialog().getByText('本次外发的正文').click();
      const preview = (await page.locator('.consent-preview').textContent()) || '';
      await shot('S2-consent-dialog');
      const shown = card.includes('deepseek-sim') && card.includes('正文模型') && card.includes('附件识别服务') &&
        card.includes('发送目的') && card.includes('数据类型') && card.includes('历史片段范围') &&
        card.includes('本次外发的附件') && preview.includes('窗边');
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        dialog().getByRole('button', { name: '确认发送', exact: true }).click(),
      ]);
      await page.locator('dialog article').waitFor({ state: 'visible' });
      lastId = (await resp.json()).id;
      const d = await api('/records/' + lastId);
      const after = await extCount();
      const calls = (await status()).externalCalls;
      await btn('关闭').click();
      const ok = shown && after - before === 1 && calls.at(-1).operation === 'analyze' &&
        d.record.content === finalDraft && d.attachments.length === 1;
      return { dialogFieldsShown: shown, previewShown: preview.includes('窗边'), externalDelta: after - before,
        operation: calls.at(-1)?.operation, exactContent: d.record.content === finalDraft, attachments: d.attachments.length, ok };
    });

    await scenario('S3 cancel-zero-external-and-save', async () => {
      const text = '取消外发后仍要保存的合成原文，海边风很轻。';
      const finalDraft = await compose(text);
      const before = await extCount();
      const id = await saveExpectingDialog('cancel');
      await page.locator('dialog article').waitFor({ state: 'visible' });
      const d = await api('/records/' + id);
      const after = await extCount();
      await btn('关闭').click();
      const ok = after === before && !!id && d.record.content === finalDraft && d.attachments.length === 0;
      return { externalDelta: after - before, saved: !!id, exactContent: d.record.content === finalDraft, ok };
    });

    await scenario('S4 provider-switch-requires-new-consent', async () => {
      // Issue a token under the old provider, then switch and call the API directly with it.
      const old = await api('/consent/preview', postOpts({
        operation: 'analyze', content: '切换服务商后的直接调用合成文本', record_date: '2026-11-18', attachments: [],
      }));
      const issued = await page.evaluate((descriptor) =>
        fetch('/api/consent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
          body: JSON.stringify({ descriptor }),
        }).then((r) => r.json()), old.descriptor);
      await control({ provider: 'second-sim' });
      const before = await extCount();
      const direct = await page.evaluate((token) =>
        fetch('/api/records', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1', 'X-External-Consent': token },
          body: JSON.stringify({ content: '切换服务商后的直接调用合成文本', record_date: '2026-11-18' }),
        }).then((r) => r.status), issued.token);
      const after = await extCount();
      // UI path: saving now must ask again under the new provider.
      await compose('切换服务商后重新确认的合成正文。');
      await btn('保存记录').click();
      await dialog().waitFor({ state: 'visible' });
      const text = (await dialog().textContent()) || '';
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await page.locator('dialog article').waitFor({ state: 'visible' });
      await btn('关闭').click();
      const ok = direct === 200 && after === before && text.includes('second-sim') && (await extCount()) === before;
      return { oldTokenDirectStatus: direct, externalDelta: after - before, reconsentShown: text.includes('second-sim'), ok };
    });

    await scenario('S5 answer-history-consent', async () => {
      await nav('记忆对话');
      const before = await extCount();
      await page.getByLabel('你的问题').fill('窗边、读书');
      await btn('发送问题').click();
      await dialog().waitFor({ state: 'visible' });
      const text = (await dialog().textContent()) || '';
      const historyShown = text.includes('历史片段范围') && /最多 \d+ 条历史记录片段/.test(text);
      await shot('S5-answer-consent');
      await dialog().getByRole('button', { name: '确认发送', exact: true }).click();
      await page.locator('.thread .source').first().waitFor({ state: 'visible' });
      const after = await extCount();
      const calls = (await status()).externalCalls;
      // Cancelling a second question must not add any external call.
      await page.getByLabel('你的问题').fill('火星旅行计划');
      await btn('发送问题').click();
      await dialog().waitFor({ state: 'visible' });
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await page.waitForTimeout(400);
      const afterCancel = await extCount();
      const ok = historyShown && after - before === 1 && calls.at(-1).operation === 'answer' && afterCancel === after;
      return { historyShown, externalDelta: after - before, operation: calls.at(-1)?.operation, afterCancel, ok };
    });

    await scenario('S6 reprocess-consent', async () => {
      await nav('我的记录');
      await page.locator('.timeline .row').filter({ hasText: '外部分析的一段' }).first().click();
      await page.locator('dialog article').waitFor({ state: 'visible' });
      const before = await extCount();
      page.once('dialog', (d) => d.accept()); // SG-01 second confirmation for retry
      await btn('重新处理').click();
      await dialog().waitFor({ state: 'visible' });
      const text = (await dialog().textContent()) || '';
      await dialog().getByRole('button', { name: '确认发送', exact: true }).click();
      await page.waitForTimeout(500);
      const calls = (await status()).externalCalls;
      const after = calls.length;
      await btn('关闭').click();
      const ok = text.includes('重新处理本条记录') && after - before === 1 && calls.at(-1).operation === 'reprocess';
      return { purposeShown: text.includes('重新处理本条记录'), externalDelta: after - before, operation: calls.at(-1)?.operation, ok };
    });

    await scenario('S7 unauthorized-direct-call-no-external', async () => {
      const before = await extCount();
      const r1 = await page.evaluate(() => fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
        body: JSON.stringify({ content: '未授权直接接口调用的合成正文', record_date: '2026-11-18' }),
      }).then((r) => r.status));
      const r2 = await page.evaluate(() => fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
        body: JSON.stringify({ q: '窗边' }),
      }).then((r) => r.status));
      const after = await extCount();
      const ok = r1 === 200 && r2 === 200 && after === before;
      return { recordsStatus: r1, chatStatus: r2, externalDelta: after - before, ok };
    });

    await scenario('S8 duplicate-token-and-regression', async () => {
      const before = await extCount();
      const p = await api('/consent/preview', postOpts({
        operation: 'analyze', content: '重复提交检查合成正文', record_date: '2026-11-18', attachments: [],
      }));
      const issued = await page.evaluate((descriptor) =>
        fetch('/api/consent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
          body: JSON.stringify({ descriptor }),
        }).then((r) => r.json()), p.descriptor);
      const post = (token) => page.evaluate((t) => fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1', 'X-External-Consent': t },
        body: JSON.stringify({ content: '重复提交检查合成正文', record_date: '2026-11-18' }),
      }).then((r) => r.status), token);
      const s1 = await post(issued.token), s2 = await post(issued.token);
      const after = await extCount();
      // Existing flows still work: keyword retrieval and narrow viewport.
      await nav('我的记忆');
      await page.getByRole('button', { name: '检索', exact: true }).click();
      await page.getByLabel('搜索模式').selectOption('keyword');
      await page.getByLabel('搜索内容').fill('窗边');
      await btn('搜索').click();
      await page.waitForTimeout(300);
      const hits = await page.locator('.source').count();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await shot('S8-narrow');
      await page.setViewportSize({ width: 1366, height: 844 });
      const ok = s1 === 200 && s2 === 200 && after - before === 1 && hits >= 1 && overflow <= 1;
      return { firstPost: s1, duplicatePost: s2, externalDelta: after - before, keywordHits: hits, narrowOverflow: overflow, ok };
    });

    await scenario('S10 narrow-consent-dialog', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await nav('写下记录');
      await body().fill('窄屏下确认外发的合成正文。');
      await date().fill('2026-11-18');
      await btn('保存记录').click();
      await dialog().waitFor({ state: 'visible' });
      const metrics = await page.evaluate(() => {
        const c = document.querySelector('.consent-card');
        const d = document.querySelector('dialog.consent-overlay');
        return {
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          cardOverflow: c ? c.scrollWidth - c.clientWidth : -1,
          overlayWidth: d ? d.clientWidth : -1,
          actions: c ? [...c.querySelectorAll('.consent-actions button')].map((x) => x.textContent) : [],
        };
      });
      await shot('S10-narrow-consent');
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await page.locator('dialog article').waitFor({ state: 'visible' });
      await btn('关闭').click();
      await page.setViewportSize({ width: 1366, height: 844 });
      const ok = metrics.pageOverflow <= 1 && metrics.cardOverflow <= 1 &&
        metrics.actions.includes('取消') && metrics.actions.includes('确认发送');
      return { ...metrics, ok };
    });

    await scenario('S11 escape-cancel-default-deny-and-no-busy', async () => {
      await control({ provider: 'deepseek-sim' });
      await nav('写下记录');
      await body().fill('Escape 取消后仍保存的合成正文。');
      await date().fill('2026-11-18');
      const before = await extCount();
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        (async () => {
          await btn('保存记录').click();
          await dialog().waitFor({ state: 'visible' });
          await page.keyboard.press('Escape');
        })(),
      ]);
      const id = (await resp.json()).id;
      await page.locator('dialog article').waitFor({ state: 'visible' });
      const after = await extCount();
      const closed = !(await dialog().count()) && !(await page.evaluate(() => document.querySelector('dialog.consent-overlay')?.open));
      const saved = await api('/records/' + id);
      await btn('关闭').click();
      // No leftover busy state: a second save asks again and completes.
      await compose('Escape 后再次保存的合成正文。');
      const [resp2] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        (async () => { await btn('保存记录').click(); await dialog().waitFor({ state: 'visible' }); await dialog().getByRole('button', { name: '取消', exact: true }).click(); })(),
      ]);
      await page.locator('dialog article').waitFor({ state: 'visible' });
      await btn('关闭').click();
      const ok = closed && after === before && saved.record.content === 'Escape 取消后仍保存的合成正文。' &&
        (await resp2.json()).id && (await extCount()) === before;
      return { dialogClosed: closed, externalDelta: after - before, savedContent: saved.record.content, secondSave: !!(await resp2.json()).id, ok };
    });

    await scenario('S12 transparency-shows-real-body-attachments-history', async () => {
      const created = await page.evaluate(() => fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
        body: JSON.stringify({ content: '透明度验收合成正文，窗边读书，人工智能。', record_date: '2026-11-18' }),
      }).then((r) => r.json()));
      const doc = await api('/records/' + created.id);
      await page.evaluate(([id, fid]) => fetch('/api/records/' + id + '/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1' },
        body: JSON.stringify([{ id: fid, status: 'confirmed' }]),
      }).then((r) => r.status), [created.id, doc.facts[0].id]);
      const info = await api('/consent/preview', postOpts({ operation: 'answer', q: '读书' }));
      const expectedQuote = info.display.history[0]?.quote || '';
      const expectedFact = info.display.history.flatMap((h) => h.facts.map((f) => f.content))[0] || '';
      await nav('我的记录');
      await nav('记忆对话');
      const before = await extCount();
      await page.getByLabel('你的问题').fill('读书');
      await btn('发送问题').click();
      await dialog().waitFor({ state: 'visible' });
      const text = (await dialog().textContent()) || '';
      await shot('S12-transparency');
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await page.waitForTimeout(300);
      const ok = text.includes('正文模型') && text.includes('附件识别服务') && text.includes('本次发送的问题') &&
        text.includes('读书') && text.includes('本次引用的历史片段与已确认记忆') &&
        !!expectedQuote && text.includes(expectedQuote) && !!expectedFact && text.includes(expectedFact) &&
        (await extCount()) === before;
      return { hasBody: text.includes('本次发送的问题'), hasHistory: text.includes('本次引用的历史片段与已确认记忆'),
        hasQuote: text.includes(expectedQuote), hasConfirmedMemory: !!expectedFact && text.includes(expectedFact),
        serviceSplit: text.includes('正文模型') && text.includes('附件识别服务'), ok };
    });

    await scenario('S13 long-content-expandable', async () => {
      await nav('写下记录');
      const long = '超长正文展开验收。' .repeat(45);
      await compose(long);
      await btn('保存记录').click();
      await dialog().waitFor({ state: 'visible' });
      const summary = (await dialog().textContent()) || '';
      await dialog().getByText('本次外发的正文').click();
      const short = (await page.locator('.consent-preview').first().textContent()) || '';
      await page.getByRole('button', { name: '展开全文', exact: true }).click();
      const full = (await page.locator('.consent-preview').first().textContent()) || '';
      await shot('S13-expand');
      await dialog().getByRole('button', { name: '取消', exact: true }).click();
      await page.locator('dialog article').waitFor({ state: 'visible' });
      await btn('关闭').click();
      const ok = summary.includes('可展开查看完整内容') && short.endsWith('…') && full === long;
      return { length: long.length, truncated: short.endsWith('…'), fullShown: full === long, ok };
    });

    await scenario('S14 scope-change-requires-reconfirm', async () => {
      const before = await extCount();
      const scope = (content) => ({ operation: 'analyze', content, record_date: '2026-11-18', attachments: [] });
      const issue = async (sc) => {
        const info = await api('/consent/preview', postOpts(sc));
        return api('/consent', postOpts({ descriptor: info.descriptor }));
      };
      const t1 = await issue(scope('范围检查原文甲'));
      const changed = await page.evaluate((token) => fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1', 'X-External-Consent': token },
        body: JSON.stringify({ content: '范围检查原文乙', record_date: '2026-11-18' }),
      }).then((r) => r.status), t1.token);
      const mid = await extCount();
      const t2 = await issue(scope('范围检查原文乙'));
      const matched = await page.evaluate((token) => fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Journal': '1', 'X-External-Consent': token },
        body: JSON.stringify({ content: '范围检查原文乙', record_date: '2026-11-18' }),
      }).then((r) => r.status), t2.token);
      const after = await extCount();
      const forged = await api('/consent', postOpts({ descriptor: '0'.repeat(32) }));
      const ok = changed === 200 && matched === 200 && mid === before && after - before === 1 && forged.detail;
      return { changedStatus: changed, matchedStatus: matched, externalBefore: mid - before, externalAfter: after - before, forgedRejected: !!forged.detail, ok };
    });

    await scenario('S15 cancel-local-degradation', async () => {
      await control({ provider: 'mock' });
      const baseline = await api('/chat', postOpts({ q: '窗边' }));
      await control({ provider: 'deepseek-sim' });
      const before = await extCount();
      const cancelled = await api('/chat', postOpts({ q: '窗边' }));
      const rec = await api('/records', postOpts({ content: '取消授权后本地降级的合成正文，读书很开心。', record_date: '2026-11-18' }));
      const doc = await api('/records/' + rec.id);
      const after = await extCount();
      const ok = baseline.sources.length >= 1 && cancelled.provider === 'local' &&
        cancelled.sources.length === baseline.sources.length && doc.record.content === '取消授权后本地降级的合成正文，读书很开心。' &&
        doc.facts.length > 0 && doc.facts.every((f) => f.provider === 'local') && after === before;
      return { baselineSources: baseline.sources.length, cancelSources: cancelled.sources.length,
        answerProvider: cancelled.provider, factProviders: [...new Set(doc.facts.map((f) => f.provider))], externalDelta: after - before, ok };
    });

    await scenario('S9 console-and-network-hygiene', async () => {
      const unexpected = browserLogs.filter((x) =>
        !((x.type === 'requestfailed' && x.error === 'net::ERR_ABORTED') ||
          (x.type === 'http' && (x.status === 400 || x.status === 404 || (x.status === 409 && x.url.includes('/api/consent')))) ||
          (x.type === 'console.error' && /Failed to load resource: the server responded with a status of (404|409)/.test(x.text))));
      return { totalLogs: browserLogs.length, unexpected: unexpected.length, logs: unexpected.slice(0, 4), ok: unexpected.length === 0 };
    });
  } finally {
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(OUT, 'browser-logs.json'), JSON.stringify(browserLogs, null, 2));
    await browser.close();
    const failed = results.filter((r) => !r.pass).length;
    console.log(`TOTAL=${results.length} PASS=${results.length - failed} FAIL=${failed}`);
    if (failed || results.length !== 15) process.exitCode = 1;
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
