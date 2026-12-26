// SG-08 cross-module acceptance rehearsal on synthetic mock API.
// No real data, no paid models, no browser-true-device claim.
const fs = require('fs');
const path = require('path');
const { chromium } = require('/tmp/sg01-tools/node_modules/playwright-core');

const OUT = process.env.SG08_OUT || '/tmp/sg08-run';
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
    if (r.status() >= 400 && !r.url().includes('favicon.ico'))
      browserLogs.push({ type: 'http', status: r.status(), url: r.url() });
  });
  const btn = (s) => page.getByRole('button', { name: s, exact: true });
  const link = (s) => page.getByRole('link', { name: s, exact: true }).click();
  const body = () => page.getByLabel('记录正文');
  const date = () => page.getByLabel('记录日期');
  const shot = (n) => page.screenshot({ path: path.join(OUT, 'shot-' + n + '.png'), fullPage: false }).catch(() => {});
  const api = (p, opts) => page.evaluate(([path, options]) => fetch('/api' + path, options).then((r) => r.json()), [p, opts]);
  let recId = '';
  const userA = 'qa_sg08_a';
  const userB = 'qa_sg08_b';
  let original = '';
  // Editor's FINAL full body before saving (includes auto-inserted image link).
  let savedContent = '';
  const RECORD_DATE = '2026-11-16';

  async function login(name, register = false) {
    if (register) await btn('第一次来？创建账号').click();
    await page.locator('[name=name]').fill(name);
    await page.locator('[name=password]').fill('only-test-sg08');
    await btn(register ? '注册并开始记录' : '登录').click();
    await body().waitFor({ state: 'visible' });
  }
  async function logout() {
    await btn('账号菜单').click();
    await page.getByTitle('退出登录').click();
    await btn('登录').waitFor({ state: 'visible' });
  }
  async function openRecordByText(text) {
    await page.locator('.timeline .row').filter({ hasText: text }).first().click();
    await page.locator('dialog article').waitFor({ state: 'visible' });
  }
  async function nav(section) {
    if (await btn('打开侧边栏').isVisible().catch(() => false)) await btn('打开侧边栏').click();
    await link(section);
  }

  try {
    await fetch('http://127.0.0.1:8000/__control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"reset":true}' });
    await page.goto(BASE);

    await scenario('S1 register-login-switch', async () => {
      await login(userA, true);
      const meA = await api('/me');
      await logout();
      await page.locator('[name=name]').fill('no_such_user_sg08');
      await page.locator('[name=password]').fill('only-test-sg08');
      await btn('登录').click();
      const authErr = await page.locator('.login [role=alert]').textContent();
      await login(userA);
      const meA2 = await api('/me');
      return { registered: meA.name, wrongPasswordRejected: authErr.includes('不正确'), reloginSameOwner: meA.id === meA2.id, ok: authErr.includes('不正确') && meA.id === meA2.id };
    });

    await scenario('S2 markdown-tags-image-audio', async () => {
      original = '# 周末的片段\n\n今天在 **窗边** 读书，非常开心，还看了电影。 #上海 #阅读\n\n> 还想再来这里。\n\n行内 `#代码` 和 [链接](https://example.org/#锚点) 不生成标签。';
      await body().fill(original);
      await date().fill('2026-11-16');
      await page.locator('input[aria-label="图片文件"]').setInputFiles({ name: 'synth.png', mimeType: 'image/png', buffer: PNG });
      await page.locator('input[aria-label="音频文件"]').setInputFiles({ name: 'synth.wav', mimeType: 'audio/wav', buffer: WAV });
      await page.getByLabel('语音转写').fill('窗边的安静录音');
      // Wait until the image link has been auto-inserted, then capture the editor's final full body.
      await page.waitForFunction(
        () => document.querySelector('[aria-label="记录正文"]')?.value.includes('![图片]'),
        null, { timeout: 8000 },
      );
      savedContent = await body().inputValue();
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        btn('保存记录').click(),
      ]);
      recId = (await resp.json()).id;
      await page.locator('dialog article').waitFor({ state: 'visible' });
      const html = await page.locator('dialog article').innerHTML();
      const detail = await api('/records/' + recId);
      const exactContent = detail.record.content === savedContent;
      const ok = html.includes('<h1') && html.includes('<strong>窗边</strong>') && html.includes('<blockquote') &&
        detail.attachments.length === 2 && detail.marks.some((m) => m.name === '上海' && m.source === 'markdown') &&
        detail.marks.some((m) => m.name === '阅读') &&
        savedContent !== original && savedContent.includes('![图片]') && exactContent;
      await shot('S2-detail');
      return { id: recId, markdownRendered: html.includes('<h1'), tags: detail.marks.map((m) => m.name), attachments: detail.attachments.length, finalDraftLength: savedContent.length, imageLinkInFinalDraft: savedContent.includes('![图片]'), exactContentSaved: exactContent, ok };
    });

    await scenario('S3 save-refresh-reopen-consistency', async () => {
      await btn('关闭').click();
      await page.reload();
      await link('我的记录');
      await openRecordByText('周末的片段');
      const article = (await page.locator('dialog article').textContent()).trim();
      const d = await api('/records/' + recId);
      const apiExact = d.record.content === savedContent;
      // Reopen the editor and compare its full body character-for-character.
      await btn('编辑原文').click();
      const editorValue = await page.locator('dialog').getByLabel('记录正文').inputValue();
      await page.locator('dialog').getByRole('button', { name: '取消', exact: true }).click();
      const editorExact = editorValue === savedContent;
      const ok = apiExact && editorExact && d.record.record_date === RECORD_DATE && article.includes('窗边') && d.attachments.length === 2;
      return { date: d.record.record_date, apiExactContent: apiExact, editorExactContent: editorExact, editorBodyLength: editorValue.length, attachments: d.attachments.length, ok };
    });

    await scenario('S4 edit-draft-recovery-interruption', async () => {
      await btn('关闭').click();
      await link('写下记录');
      const draft = '沿海散步，今天很开心。';
      await body().fill(draft);
      await date().fill('2026-11-17');
      await page.route('**/api/records', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
      await btn('保存记录').click();
      const alert = await page.locator('.compose [role=alert]').textContent();
      await page.unroute('**/api/records');
      await page.reload();
      const kept = await body().inputValue();
      const keptDate = await date().inputValue();
      const [saved] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/api/records') && r.request().method() === 'POST'),
        btn('保存记录').click(),
      ]);
      const newId = (await saved.json()).id;
      await btn('关闭').click();
      await link('我的记录');
      await openRecordByText('周末的片段');
      const before = await api('/records/' + recId);
      await btn('编辑原文').click();
      await page.locator('dialog').getByLabel('记录正文').fill(before.record.content + '\n补充一句：海边风很轻。');
      await btn('保存修改').click();
      await page.waitForTimeout(400);
      const after = await api('/records/' + recId);
      const ok = alert.includes('输入已保留') && kept === draft && keptDate === '2026-11-17' &&
        !!newId && after.record.version !== before.record.version && after.record.content.includes('补充一句：海边风很轻。');
      return { offlineAlertKeptInput: alert.includes('输入已保留'), draftRestored: kept === draft && keptDate === '2026-11-17', newRecordSaved: !!newId, editedVersion: after.record.version, versionBumped: after.record.version !== before.record.version, ok };
    });

    await scenario('S5 ai-extract-modify-confirm-reject', async () => {
      // Detail dialog for recId is still open after S4 edit.
      const factBox = (word) => page.locator('dialog .fact').filter({ hasText: '原文依据：「' + word + '」' });
      await factBox('读书').getByRole('button', { name: '确认', exact: true }).click();
      await factBox('电影').getByRole('button', { name: '拒绝', exact: true }).click();
      await factBox('开心').getByRole('button', { name: '修改', exact: true }).click();
      await page.getByLabel('修改后的记忆').fill('那天情绪很高涨');
      await btn('保存修改').click();
      await page.waitForTimeout(350);
      const d = await api('/records/' + recId);
      const byQuote = Object.fromEntries(d.facts.map((f) => [f.source_quote, f]));
      const uiCorrected = await page.locator('dialog .fact').filter({ hasText: '那天情绪很高涨' }).textContent();
      const ok = byQuote['读书']?.confirmation_status === 'confirmed' && byQuote['电影']?.confirmation_status === 'rejected' &&
        byQuote['开心']?.confirmation_status === 'confirmed' && byQuote['开心']?.user_corrected === true &&
        byQuote['开心']?.fact_content === '那天情绪很高涨' && uiCorrected.includes('你已修正');
      return { confirmed: byQuote['读书']?.confirmation_status, rejected: byQuote['电影']?.confirmation_status, corrected: byQuote['开心']?.confirmation_status, userCorrected: byQuote['开心']?.user_corrected, correctedText: byQuote['开心']?.fact_content, ok };
    });

    await scenario('S6 timeline-calendar-tag-keyword-retrieval', async () => {
      await btn('关闭').click();
      await link('我的记录');
      await page.getByLabel('搜索原文').fill('窗边');
      await page.waitForTimeout(350);
      const timelineCount = await page.locator('.timeline .row').count();
      const tagLabels = (await page.locator('.row-labels').first().textContent()).trim();
      await btn('日历').click();
      // Month-independent navigation: anchor on "今天", then hop to the record's month.
      const monthLabel = () => page.locator('section.month strong').first().textContent();
      const monthIndex = (t) => {
        const m = /(\d{4})\s*年\s*(\d{1,2})\s*月/.exec(t || '');
        return m ? Number(m[1]) * 12 + Number(m[2]) : NaN;
      };
      const targetMonth = Number(RECORD_DATE.slice(0, 4)) * 12 + Number(RECORD_DATE.slice(5, 7));
      await page.getByRole('button', { name: '今天', exact: true }).click();
      await page.waitForTimeout(150);
      let hops = 0;
      while (monthIndex(await monthLabel()) !== targetMonth && hops < 36) {
        await btn(monthIndex(await monthLabel()) > targetMonth ? '上个月' : '下个月').click();
        await page.waitForTimeout(120);
        hops++;
      }
      const monthReached = monthIndex(await monthLabel()) === targetMonth;
      const dayBtn = page.locator('section.month button[aria-label^="' + RECORD_DATE + '"]');
      // marks are cleared while /archive is loading; wait for the month's data to settle.
      await page.waitForFunction(
        (d) => !!document.querySelector('section.month button[aria-label^="' + d + '"].marked'),
        RECORD_DATE, { timeout: 8000 },
      );
      const dayMarked = ((await dayBtn.getAttribute('class')) || '').includes('marked');
      await dayBtn.click();
      await page.waitForTimeout(350);
      const marked = await page.locator('.marked').count();
      const dayRows = await page.locator('.timeline .row').count();
      await page.getByLabel('搜索原文').fill('');
      await link('我的记忆');
      await page.getByRole('button', { name: '检索', exact: true }).click();
      await page.getByLabel('搜索模式').selectOption('keyword');
      await page.getByLabel('搜索内容').fill('窗边');
      await btn('搜索').click();
      await page.waitForTimeout(300);
      const searchHits = await page.locator('.source').count();
      await shot('S6-search');
      const ok = timelineCount >= 1 && marked >= 1 && tagLabels.includes('上海') && searchHits >= 1 &&
        monthReached && dayMarked && dayRows >= 1;
      return { timelineCount, markedDates: marked, rowLabels: tagLabels, keywordHits: searchHits,
        calendarMonthReached: monthReached, calendarHops: hops, targetDayMarked: dayMarked, dayRows, ok };
    });

    await scenario('S13 tag-filter-hit-exclusion-and-reset', async () => {
      await nav('我的记录');
      if ((await btn('时间轴').getAttribute('aria-pressed')) === 'false') await btn('时间轴').click();
      await page.getByLabel('搜索原文').fill('');
      await page.waitForTimeout(350);
      const allRows = await page.locator('.timeline .row').allTextContents();
      const baseline = allRows.length;
      await page.locator('.tag-library summary').click();
      await page.locator('.tag-library details .tokens button').filter({ hasText: '上海' }).first().click();
      await page.waitForTimeout(450);
      const filteredRows = await page.locator('.timeline .row').allTextContents();
      const targetHit = filteredRows.length === 1 && filteredRows[0].includes('周末的片段');
      const unrelatedExcluded = !filteredRows.some((t) => t.includes('沿海散步'));
      await page.locator('.tag-library > .tokens button').filter({ hasText: '#上海' }).first().click();
      await page.waitForTimeout(450);
      const restoredRows = await page.locator('.timeline .row').allTextContents();
      const restored = restoredRows.length === baseline && restoredRows.some((t) => t.includes('沿海散步'));
      const ok = baseline >= 2 && targetHit && unrelatedExcluded && restored;
      return { baseline, filtered: filteredRows.length, targetHit, unrelatedExcluded, restored: restoredRows.length, filterReset: restored, ok };
    });

    await scenario('S7 chat-citation-opens-correct-source', async () => {
      await link('记忆对话');
      await page.getByLabel('你的问题').fill('窗边、读书');
      await btn('发送问题').click();
      await page.locator('.source').first().waitFor({ state: 'visible' });
      const sources = await page.locator('.source').count();
      await page.locator('.source').first().click();
      await page.locator('dialog article').waitFor({ state: 'visible' });
      const text = (await page.locator('dialog article').textContent()).trim();
      await shot('S7-citation');
      const ok = sources > 0 && text.includes('窗边') && text.includes('还想再来这里');
      return { sources, openedMatchesOriginal: text.includes('窗边') && text.includes('还想再来这里'), ok };
    });

    await scenario('S8 mock-refusal-display-only', async () => {
      // ONLY verifies the synthetic mock API's refusal display in the UI.
      // Real backend refusal logic (backend/app/dialogue.py respond(): "现有记录不足，无法确定。")
      // is covered by backend/tests/test_dialogue.py::test_unknown, pending Codex isolated-PG verification.
      await btn('关闭').click();
      await link('记忆对话');
      if (await btn('清空对话').isVisible().catch(() => false)) await btn('清空对话').click();
      await page.getByLabel('你的问题').fill('火星上的旅行计划是哪一天出发的？');
      await btn('发送问题').click();
      await page.locator('.thread .quiet').waitFor({ state: 'visible' });
      const text = await page.locator('.thread').textContent();
      const sources = await page.locator('.thread .source').count();
      const ok = text.includes('不能给出确定结论') && sources === 0;
      return { layer: 'synthetic-mock-frontend', refusesDeterministic: text.includes('不能给出确定结论'), sources,
        backendRefusalLogic: 'pending-codex-verification', backendTest: 'backend/tests/test_dialogue.py::test_unknown', ok };
    });

    await scenario('S9 cross-account-isolation', async () => {
      await logout();
      await login(userB, true);
      const listB = await api('/records?offset=0');
      const searchB = await api('/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: '窗边', mode: 'keyword' }) });
      const directB = await page.evaluate((id) => fetch('/api/records/' + id).then((r) => r.status), recId);
      await link('记忆对话');
      await page.getByLabel('你的问题').fill('窗边');
      await btn('发送问题').click();
      await page.locator('.thread .quiet').waitFor({ state: 'visible' });
      const chatSources = await page.locator('.thread .source').count();
      await logout();
      await login(userA);
      const listA = await api('/records?offset=0');
      const ok = !listB.length && !searchB.results.length && directB === 404 && chatSources === 0 && listA.length >= 2;
      return { recordsB: listB.length, searchHitsB: searchB.results.length, directGetStatus: directB, chatSourcesB: chatSources, recordsAAfterSwitch: listA.length, ok };
    });

    await scenario('S10 narrow-viewport-adaptation', async () => {
      const widths = [390, 1366];
      const checks = [];
      for (const w of widths) {
        await page.setViewportSize({ width: w, height: 844 });
        await page.waitForTimeout(200);
        for (const section of ['写下记录', '我的记录', '我的记忆', '记忆对话']) {
          await nav(section);
          await page.waitForTimeout(250);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          checks.push({ w, section, overflow });
        }
        if (w === 390) await shot('S10-narrow-chat');
      }
      await page.setViewportSize({ width: 1366, height: 844 });
      return { checks, ok: checks.every((c) => c.overflow <= 1) };
    });

    await scenario('S12 narrow-detail-dialog-adaptation', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await nav('我的记录');
      await openRecordByText('周末的片段');
      await page.waitForTimeout(250);
      const metrics = await page.evaluate(() => {
        const d = document.querySelector('dialog');
        const a = document.querySelector('dialog article');
        return {
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          dialogOverflow: d ? d.scrollWidth - d.clientWidth : -1,
          articleOverflow: a ? a.scrollWidth - a.clientWidth : -1,
          closeVisible: !!d && d.querySelector('button') !== null,
        };
      });
      await shot('S12-narrow-detail');
      await btn('关闭').click();
      await page.setViewportSize({ width: 1366, height: 844 });
      return { ...metrics, ok: metrics.pageOverflow <= 1 && metrics.dialogOverflow <= 1 && metrics.articleOverflow <= 1 };
    });

    await scenario('S11 console-and-network-hygiene', async () => {
      const expected = [
        (x) => x.type === 'http' && x.status === 401 && x.url.endsWith('/api/login'),
        (x) => x.type === 'http' && x.status === 404 && x.url.includes('/api/records/' + recId),
        (x) => x.type === 'requestfailed' && x.error === 'net::ERR_FAILED',
        (x) => x.type === 'requestfailed' && x.error === 'net::ERR_ABORTED',
        (x) => x.type === 'console.error' && (x.text.includes('401 (Unauthorized)') || x.text.includes('404 (Not Found)') || x.text.includes('ERR_FAILED')),
      ];
      const unexpected = browserLogs.filter((x) => !expected.some((f) => f(x)));
      return { totalLogs: browserLogs.length, unexpected: unexpected.length, logs: unexpected.slice(0, 5), ok: unexpected.length === 0 };
    });
  } finally {
    fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    fs.writeFileSync(path.join(OUT, 'browser-logs.json'), JSON.stringify(browserLogs, null, 2));
    await browser.close();
    const failed = results.filter((r) => !r.pass).length;
    console.log(`TOTAL=${results.length} PASS=${results.length - failed} FAIL=${failed}`);
    if (failed || results.length !== 13) process.exitCode = 1;
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
