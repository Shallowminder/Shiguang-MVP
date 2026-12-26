// Isolated browser regression for SG-01. Uses synthetic mock API + local Chrome only.
// Does not touch real user data or paid models. Original 13 scenarios and assertions preserved.
const fs = require('fs');
const path = require('path');
const OUT = process.env.SG01_OUT || '/tmp/sg01-tools';
fs.mkdirSync(OUT, { recursive: true });
const PW = process.env.SG01_PLAYWRIGHT || '/tmp/sg01-tools/node_modules/playwright-core';
const { chromium } = require(PW);
const { finish } = require('./check-results');

const BASE = 'http://127.0.0.1:3000';
const CTRL = 'http://127.0.0.1:8000/__control';
const EXEC = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function control(state) {
  const r = await fetch(CTRL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reset', state }),
  });
  return r.json();
}
async function complete() {
  const r = await fetch(CTRL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'complete' }),
  });
  return r.json();
}
async function snapshot() { return (await fetch(CTRL)).json(); }

const results = [];
const browserLogs = [];
let logScenario = 0;
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(detail));
}
function attachLogs(page, label) {
  page.on('console', (msg) => browserLogs.push({
    scenario: label, type: 'console.' + msg.type(), text: msg.text(), ts: new Date().toISOString()
  }));
  page.on('pageerror', (err) => browserLogs.push({
    scenario: label, type: 'pageerror', text: String(err), ts: new Date().toISOString()
  }));
  page.on('requestfailed', (req) => browserLogs.push({
    scenario: label, type: 'requestfailed', text: (req.failure() && req.failure().errorText) || 'unknown',
    url: req.url(), ts: new Date().toISOString()
  }));
  page.on('response', (r) => {
    if (r.status() >= 400) browserLogs.push({
      scenario: label, type: 'http.' + r.status(), text: '', url: r.url(), ts: new Date().toISOString()
    });
  });
}
async function openDetail(page) {
  attachLogs(page, 'scenario-' + (++logScenario));
  // Browser auto-requests /favicon.ico, which the isolated app does not ship.
  // Fulfill it so real 404s are never hidden behind fixture noise.
  await page.route('**/favicon.ico', (route) => route.fulfill({ status: 204 }));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.locator('.recent-list button').first().waitFor({ timeout: 15000 });
  await page.locator('.recent-list button').first().click();
  await page.locator('dialog.entry-detail').waitFor({ timeout: 10000 });
}

// Minimal valid 1x1 PNG for synthetic attachment staging.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
);

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  try {
    // A. record/attachment persistent pending -> 60s budget, backoff, stall, no auto retry
    for (const pendingKind of ['record', 'attachment']) {
      await control({ detailMode: 'persistent-pending', pendingKind });
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(64000);
      const snap = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      const intervals = snap.getTimes.slice(1).map((t, i) => Number((t - snap.getTimes[i]).toFixed(1)));
      const stalledMsg = pendingKind === 'record'
        ? '原文已保存，整理超时，可点击「重新处理」重试。'
        : '原文已保存，附件整理超时，可点击「重新处理」重试。';
      const at60 = snap.getCount;
      await page.waitForTimeout(8000);
      const after = await snapshot();
      record(
        'bounded-polling-' + pendingKind,
        snap.getCount >= 9 && snap.getCount <= 11 &&
          intervals.slice(0, 4).every((v, i) => Math.abs(v - [1.6, 3.2, 6.4, 8][i]) <= 0.6) &&
          text.includes(stalledMsg) && snap.retryCount === 0 && after.getCount === at60,
        { getCount: at60, getCountAfterExtra8s: after.getCount, intervals,
          retryCount: snap.retryCount, stalledMsgFound: text.includes(stalledMsg) }
      );
      await page.close();
    }

    // B. request timeout (10s hang) -> stops, friendly message, no auto retry
    await control({ detailMode: 'hang', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(12000);
      const snap = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      const at = snap.getCount;
      await page.waitForTimeout(3000);
      const after = await snapshot();
      record('request-timeout-10s',
        text.includes('读取超时，原文仍已保存') && snap.retryCount === 0 && after.getCount === at,
        { getCount: at, getCountAfterExtra3s: after.getCount, retryCount: snap.retryCount,
          hasTimeoutMessage: text.includes('读取超时，原文仍已保存') });
      await page.close();
    }

    // C. network error -> error banner + 重新查看 resumes GET only
    await control({ detailMode: 'network-error', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.locator('dialog.entry-detail [role=alert]').waitFor({ timeout: 8000 });
      const before = await snapshot();
      await control({ detailMode: 'persistent-pending', pendingKind: 'record', getCount: before.getCount, getTimes: before.getTimes, retryCount: before.retryCount });
      await page.getByRole('button', { name: '重新查看', exact: true }).first().click();
      await page.waitForTimeout(2200);
      const after = await snapshot();
      record('network-error-and-recheck',
        after.getCount > before.getCount && after.retryCount === 0,
        { getBefore: before.getCount, getAfter: after.getCount, retryCount: after.retryCount });
      await page.close();
    }

    // D. slow request (3s < 10s) -> succeeds without error
    await control({ detailMode: 'slow', slowMs: 3000, pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(4200);
      const snap = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      record('slow-request-3s',
        snap.getCount >= 1 && !text.includes('读取超时') && text.includes('原文已保存，正在整理'),
        { getCount: snap.getCount, hasPendingText: text.includes('原文已保存，正在整理') });
      await page.close();
    }

    // E. close detail -> no residual polling
    await control({ detailMode: 'persistent-pending', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(2000);
      await page.getByRole('button', { name: '关闭', exact: true }).click();
      await page.locator('dialog.entry-detail').waitFor({ state: 'detached' });
      const before = await snapshot();
      await page.waitForTimeout(5000);
      const after = await snapshot();
      record('close-detail-stops-polling', after.getCount === before.getCount,
        { getBefore: before.getCount, getAfter: after.getCount });
      await page.close();
    }

    // F. confirm cancel + rapid double click on 重新处理 -> single POST, recovery
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', recoverAfterRetry: true });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(64000);
      await page.getByRole('button', { name: '重新处理', exact: true }).waitFor({ timeout: 5000 });
      page.once('dialog', (d) => d.dismiss());
      await page.getByRole('button', { name: '重新处理', exact: true }).click();
      await page.waitForTimeout(150);
      const afterCancel = await snapshot();
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: '重新处理', exact: true }).click();
      await page.waitForTimeout(50);
      await page.getByRole('button', { name: '重新处理', exact: true }).click().catch(() => {});
      await page.waitForTimeout(800);
      const afterAccept = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      const extraBefore = afterAccept.getCount;
      await page.waitForTimeout(6000);
      const settled = await snapshot();
      record('retry-confirm-and-single-post',
        afterCancel.retryCount === 0 && afterAccept.retryCount === 1 &&
          settled.retryCount === 1 && settled.version === 'v2-1' &&
          text.includes('合成已确认记忆') && text.includes('请核对以下理解') &&
          settled.getCount === extraBefore,
        { afterCancelRetry: afterCancel.retryCount, afterAcceptRetry: afterAccept.retryCount,
          finalRetry: settled.retryCount, version: settled.version, confirmedFactKept: text.includes('合成已确认记忆'),
          getAtRecovery: extraBefore, getAfter6s: settled.getCount });
      await page.close();
    }

    // G. edit concurrency -> polling paused while editing, resumes after cancel
    await control({ detailMode: 'persistent-pending', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(2000);
      await page.getByRole('button', { name: '编辑原文', exact: true }).click();
      const before = await snapshot();
      await page.waitForTimeout(6000);
      const during = await snapshot();
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await page.waitForTimeout(8000);
      const after = await snapshot();
      record('edit-concurrency-pause-resume',
        during.getCount === before.getCount && after.getCount > during.getCount,
        { before: before.getCount, duringEdit: during.getCount, afterResume: after.getCount });
      await page.close();
    }

    // H. attachment failed -> no polling, status ready
    await control({ detailMode: 'persistent-pending', pendingKind: 'attachment', attachmentStatus: 'failed', processingStatus: 'ready' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(4500);
      const snap = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      record('attachment-failed-no-polling',
        snap.getCount === 1 && text.includes('请核对以下理解') && !text.includes('超时'),
        { getCount: snap.getCount, hasReadyText: text.includes('请核对以下理解') });
      await page.close();
    }

    // I. G4: editing draft must block 重新处理 and never clear the draft
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', recoverAfterRetry: true });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(2000);
      await page.getByRole('button', { name: '编辑原文', exact: true }).click();
      const editor = page.locator('dialog.entry-detail').getByRole('textbox', { name: '记录正文' });
      await editor.waitFor({ timeout: 5000 });
      const edited = '合成草稿不可被重新处理覆盖-' + Date.now();
      await editor.fill(edited);
      let dialogCount = 0;
      page.on('dialog', (d) => { dialogCount++; d.dismiss(); });
      const retryBtnCount = await page.getByRole('button', { name: '重新处理', exact: true }).count();
      const attempt = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('dialog.entry-detail button')]
          .find((b) => b.textContent.trim() === '重新处理');
        if (!btn) return 'absent';
        btn.removeAttribute('disabled');
        btn.click();
        return 'clicked';
      });
      await page.waitForTimeout(1500);
      const snap = await snapshot();
      const textAfter = await editor.inputValue();
      const stored = await page.evaluate(() =>
        Object.entries(sessionStorage)
          .filter(([k]) => k.startsWith('shiguang.edit.'))
          .map(([, v]) => v)
      );
      record('edit-draft-blocks-retry',
        retryBtnCount === 0 && attempt === 'absent' && dialogCount === 0 && snap.retryCount === 0 &&
          textAfter === edited && stored.some((v) => v.includes(edited)),
        { retryButtonCountInEditMode: retryBtnCount, attempt, dialogCount, retryCount: snap.retryCount,
          draftPreserved: textAfter === edited, sessionDraftPreserved: stored.some((v) => v.includes(edited)) });
      await page.close();
    }

    // I2. G4: while editing a fact, 重新处理 is disabled and internal guard holds
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', recoverAfterRetry: true });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(1500);
      await page.locator('dialog.entry-detail').getByRole('button', { name: '修改', exact: true }).first().click();
      const factEditor = page.locator('dialog.entry-detail').getByRole('textbox', { name: '修改后的记忆' });
      await factEditor.waitFor({ timeout: 5000 });
      const editedFact = '合成事实草稿-' + Date.now();
      await factEditor.fill(editedFact);
      const retryBtn = page.getByRole('button', { name: '重新处理', exact: true });
      const disabled = await retryBtn.isDisabled();
      let dialogCount = 0;
      page.on('dialog', (d) => { dialogCount++; d.dismiss(); });
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('dialog.entry-detail button')]
          .find((b) => b.textContent.trim() === '重新处理');
        if (btn) btn.removeAttribute('disabled');
      });
      await retryBtn.click();
      await page.waitForTimeout(1000);
      const snap = await snapshot();
      const factAfter = await factEditor.inputValue();
      record('fact-edit-disables-retry',
        disabled === true && dialogCount === 0 && snap.retryCount === 0 && factAfter === editedFact,
        { buttonDisabled: disabled, dialogCount, retryCount: snap.retryCount, factDraftPreserved: factAfter === editedFact });
      await page.close();
    }

    // J. G3: close detail while a GET is hanging -> no timeout state update
    await control({ detailMode: 'hang', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      const closeLabel = 'scenario-' + logScenario;
      await page.waitForTimeout(2000);
      await page.getByRole('button', { name: '关闭', exact: true }).click();
      await page.locator('dialog.entry-detail').waitFor({ state: 'detached' });
      const before = await snapshot();
      await page.waitForTimeout(11500);
      const after = await snapshot();
      const lateLogs = browserLogs.filter((l) => l.scenario === closeLabel &&
        (l.type === 'pageerror' || l.type === 'console.error' || l.type === 'console.warning' || l.type.startsWith('http.5')));
      await control({ detailMode: 'persistent-pending', pendingKind: 'record' });
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.locator('.recent-list button').first().click();
      await page.locator('dialog.entry-detail').waitFor({ timeout: 10000 });
      await page.waitForTimeout(1500);
      const reopenedText = await page.locator('dialog.entry-detail').innerText();
      record('abort-on-close-no-error',
        after.getCount === before.getCount && after.retryCount === 0 &&
          lateLogs.length === 0 && !reopenedText.includes('读取超时') &&
          reopenedText.includes('原文已保存，正在整理'),
        { getBefore: before.getCount, getAfter11_5s: after.getCount, retryCount: after.retryCount,
          lateErrorOrWarningLogs: lateLogs.length, reopenedClean: !reopenedText.includes('读取超时') });
      await page.close();
    }

    // K. G1: stalled -> backend completes -> 重新查看 shows ready, no /retry
    await control({ detailMode: 'persistent-pending', pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(64000);
      const stalledSnap = await snapshot();
      const stalledText = await page.locator('dialog.entry-detail').innerText();
      await complete();
      await page.getByRole('button', { name: '重新查看', exact: true }).first().click();
      await page.waitForTimeout(1500);
      const readyText = await page.locator('dialog.entry-detail').innerText();
      const afterRecheck = await snapshot();
      await page.waitForTimeout(6000);
      const settled = await snapshot();
      record('stalled-then-ready-recheck',
        stalledSnap.getCount === 10 && stalledSnap.retryCount === 0 &&
          stalledText.includes('整理超时，可点击「重新处理」重试。') &&
          readyText.includes('请核对以下理解') && !readyText.includes('整理超时') &&
          afterRecheck.retryCount === 0 && settled.retryCount === 0 &&
          settled.getCount === afterRecheck.getCount,
        { stalledGetCount: stalledSnap.getCount, retryCount: settled.retryCount,
          readyShown: readyText.includes('请核对以下理解'), staleTimeoutGone: !readyText.includes('整理超时'),
          getAtRecheck: afterRecheck.getCount, getAfter6s: settled.getCount });
      await page.close();
    }

    // L. Round 3: stalled -> backend completes -> other successful op (confirm fact) clears stale timeout
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', factStatus: 'pending' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(64000);
      const stalledText = await page.locator('dialog.entry-detail').innerText();
      await complete();
      await page.locator('dialog.entry-detail').getByRole('button', { name: '确认', exact: true }).first().click();
      await page.waitForTimeout(1500);
      const afterText = await page.locator('dialog.entry-detail').innerText();
      const alertCount = await page.locator('dialog.entry-detail [role=alert]').count();
      const snap = await snapshot();
      record('stalled-other-op-clears-stale-error',
        stalledText.includes('整理超时') && afterText.includes('请核对以下理解') &&
          !afterText.includes('整理超时') && alertCount === 0 &&
          snap.retryCount === 0 && snap.confirmCount === 1,
        { stalledShownBefore: stalledText.includes('整理超时'), readyShownAfter: afterText.includes('请核对以下理解'),
          staleTimeoutGone: !afterText.includes('整理超时'), alertCount,
          retryCount: snap.retryCount, confirmCount: snap.confirmCount });
      await page.close();
    }

    // M. Round 3: stalled while still pending -> other successful op must not re-arm polling
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', factStatus: 'pending' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(64000);
      const stalledText = await page.locator('dialog.entry-detail').innerText();
      const before = await snapshot();
      await page.locator('dialog.entry-detail').getByRole('button', { name: '确认', exact: true }).first().click();
      await page.waitForTimeout(1500);
      const afterOp = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      await page.waitForTimeout(6000);
      const settled = await snapshot();
      record('stalled-pending-other-op-no-auto-poll',
        stalledText.includes('整理超时') && afterOp.getCount === before.getCount + 1 &&
          afterOp.confirmCount === 1 && text.includes('整理超时') &&
          settled.getCount === afterOp.getCount && settled.retryCount === 0,
        { stalledShownBefore: stalledText.includes('整理超时'), getBefore: before.getCount,
          getAfterOp: afterOp.getCount, getAfterExtra6s: settled.getCount,
          confirmCount: afterOp.confirmCount, retryCount: settled.retryCount });
      await page.close();
    }

    // N. Round 3: initial 10s timeout -> accurate copy -> 重新查看 -> manual retry -> ready, no stale error
    await control({ detailMode: 'hang', pendingKind: 'record', recoverAfterRetry: true });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(12000);
      const timeoutText = await page.locator('dialog.entry-detail').innerText();
      const before = await snapshot();
      await control({ detailMode: 'persistent-pending', pendingKind: 'record', recoverAfterRetry: true,
        version: before.version, getCount: before.getCount, getTimes: before.getTimes, retryCount: before.retryCount });
      await page.getByRole('button', { name: '重新查看', exact: true }).first().click();
      await page.waitForTimeout(1200);
      const retryBtn = page.getByRole('button', { name: '重新处理', exact: true });
      const enabled = await retryBtn.isEnabled();
      page.once('dialog', (d) => d.accept());
      await retryBtn.click();
      await page.waitForTimeout(1500);
      const readyText = await page.locator('dialog.entry-detail').innerText();
      const alertCount = await page.locator('dialog.entry-detail [role=alert]').count();
      const after = await snapshot();
      record('timeout-then-manual-retry-recovers',
        timeoutText.includes('读取超时，原文仍已保存。请点击「重新查看」重试。') &&
          before.retryCount === 0 && enabled && after.retryCount === 1 &&
          readyText.includes('请核对以下理解') &&
          !readyText.includes('整理超时') && !readyText.includes('读取超时') && alertCount === 0,
        { timeoutShownBefore: timeoutText.includes('读取超时'), accurateCopy: timeoutText.includes('请点击「重新查看」重试。'),
          retryButtonEnabledAfterRecheck: enabled, retryCount: after.retryCount,
          readyShown: readyText.includes('请核对以下理解'), staleTimeoutGone: !readyText.includes('整理超时'),
          alertCount });
      await page.close();
    }

    // O. Round 3: attachment upload and 重新处理 cannot overlap
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', recoverAfterRetry: true });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: '编辑原文', exact: true }).click();
      const beforeCount = await page.locator('dialog.entry-detail section.attachment').count();
      await page.locator('dialog.entry-detail input[aria-label="图片文件"]').setInputFiles({
        name: 'synth.png', mimeType: 'image/png', buffer: PNG,
      });
      await page.waitForTimeout(300);
      const retryDuring = await page.getByRole('button', { name: '重新处理', exact: true }).count();
      await page.waitForTimeout(2000);
      const afterCount = await page.locator('dialog.entry-detail section.attachment').count();
      const retryAfter = await page.getByRole('button', { name: '重新处理', exact: true }).count();
      const snap = await snapshot();
      record('upload-and-retry-no-overlap',
        beforeCount === 1 && afterCount === 2 && retryDuring === 0 && retryAfter === 0 &&
          snap.retryCount === 0 && snap.confirmCount === 0,
        { attachmentCountBefore: beforeCount, attachmentCountAfter: afterCount,
          retryButtonDuringUpload: retryDuring, retryButtonAfterUpload: retryAfter,
          retryCount: snap.retryCount });
      await page.close();
    }

    // P. Round 4: POST /retry hangs -> timeout releases busy/retryGuard, allows close & 重新查看, no auto repeat
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', retryMode: 'hang' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(1500);
      const closeBtn = page.getByRole('button', { name: '关闭', exact: true });
      const recheckBtn = page.getByRole('button', { name: '重新查看', exact: true }).first();
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: '重新处理', exact: true }).click();
      await page.waitForTimeout(300);
      const busyCloseDisabled = await closeBtn.isDisabled();
      await page.locator('dialog.entry-detail [role=alert]')
        .filter({ hasText: '重新处理请求超时' }).waitFor({ timeout: 13000 });
      const alertText = await page.locator('dialog.entry-detail [role=alert]').innerText();
      const afterTimeout = await snapshot();
      const closeEnabled = await closeBtn.isEnabled();
      const recheckEnabled = await recheckBtn.isEnabled();
      await recheckBtn.click();
      await page.waitForTimeout(1200);
      const afterRecheck = await snapshot();
      await closeBtn.click();
      await page.locator('dialog.entry-detail').waitFor({ state: 'detached' });
      const beforeIdle = await snapshot();
      await page.waitForTimeout(3000);
      const afterIdle = await snapshot();
      record('retry-post-timeout-releases-ui',
        busyCloseDisabled === true && closeEnabled && recheckEnabled &&
          alertText.includes('后台可能仍在处理') && alertText.includes('请勿重复提交') &&
          afterTimeout.retryCount === 1 && afterTimeout.retryAbortCount === 1 &&
          afterRecheck.getCount > afterTimeout.getCount && afterRecheck.retryCount === 1 &&
          afterIdle.retryCount === 1 && afterIdle.getCount === beforeIdle.getCount,
        { closeDisabledDuringRetry: busyCloseDisabled, closeEnabledAfterTimeout: closeEnabled,
          recheckEnabledAfterTimeout: recheckEnabled, timeoutMessage: alertText,
          retryCount: afterTimeout.retryCount, retryAbortCount: afterTimeout.retryAbortCount,
          getBeforeRecheck: afterTimeout.getCount, getAfterRecheck: afterRecheck.getCount,
          getAfterClose: afterIdle.getCount });
      await page.close();
    }

    // Q. Round 4: last GET timeout must not exceed remaining 60s polling budget
    await control({ detailMode: 'hang-after', hangAtGet: 9, pendingKind: 'record' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(63000);
      const snap = await snapshot();
      const text = await page.locator('dialog.entry-detail').innerText();
      const start = snap.getTimes[0];
      const lastGet = snap.getTimes[snap.getTimes.length - 1];
      const lastAbort = snap.getAbortTimes[snap.getAbortTimes.length - 1] || 0;
      const budgetAtLastGet = 60 - (lastGet - start);
      const overrun = Number((lastAbort - lastGet - budgetAtLastGet).toFixed(2));
      const totalElapsed = Number((lastAbort - start).toFixed(2));
      await page.waitForTimeout(8000);
      const after = await snapshot();
      record('last-get-timeout-within-60s-budget',
        snap.getCount === 9 && snap.getAbortTimes.length >= 1 &&
          totalElapsed <= 60.8 && totalElapsed >= 58.5 && overrun <= 0.8 &&
          text.includes('整理超时，可点击「重新处理」重试。') &&
          snap.retryCount === 0 && after.getCount === snap.getCount,
        { getCount: snap.getCount, start, lastGet, lastAbort,
          budgetAtLastGet: Number(budgetAtLastGet.toFixed(2)),
          actualTimeout: Number((lastAbort - lastGet).toFixed(2)),
          totalElapsed, overrun, retryCount: snap.retryCount,
          getAfterExtra8s: after.getCount, stalledShown: text.includes('整理超时') });
      await page.close();
    }

    // S. Round 5: /retry timeout warning persists while pending, clears on ready
    await control({ detailMode: 'persistent-pending', pendingKind: 'record', retryMode: 'hang' });
    {
      const page = await browser.newPage();
      await openDetail(page);
      await page.waitForTimeout(1500);
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: '重新处理', exact: true }).click();
      await page.locator('dialog.entry-detail [role=alert]')
        .filter({ hasText: '重新处理请求超时' }).waitFor({ timeout: 13000 });
      const afterTimeout = await snapshot();
      // No user action: wait for automatic polling GETs while record stays pending.
      await page.waitForTimeout(12000);
      const afterAuto = await snapshot();
      const alertText = await page.locator('dialog.entry-detail [role=alert]').innerText();
      const alertCount = await page.locator('dialog.entry-detail [role=alert]').count();
      // Manual retry again must warn about duplicate call risk; cancel -> no extra POST.
      const confirmTexts = [];
      page.on('dialog', (d) => { confirmTexts.push(d.message()); d.dismiss(); });
      await page.getByRole('button', { name: '重新处理', exact: true }).click();
      await page.waitForTimeout(400);
      const afterSecondCancel = await snapshot();
      // Backend finishes on its own -> automatic polling clears the warning.
      await complete();
      await page.locator('dialog.entry-detail').getByText('请核对以下理解').waitFor({ timeout: 12000 });
      const readyText = await page.locator('dialog.entry-detail').innerText();
      const readyAlertCount = await page.locator('dialog.entry-detail [role=alert]').count();
      const finalSnap = await snapshot();
      record('retry-timeout-warning-persists-until-ready',
        afterTimeout.retryCount === 1 && afterAuto.getCount > afterTimeout.getCount &&
          afterAuto.retryCount === 1 && alertCount === 1 &&
          alertText.includes('后台可能仍在处理') && alertText.includes('请勿重复提交') &&
          confirmTexts.length === 1 && confirmTexts[0].includes('重复调用模型') &&
          afterSecondCancel.retryCount === 1 &&
          readyText.includes('请核对以下理解') && !readyText.includes('请勿重复提交') &&
          readyAlertCount === 0 && finalSnap.retryCount === 1,
        { getAfterTimeout: afterTimeout.getCount, getAfterAutoPoll: afterAuto.getCount,
          retryCountAfterAutoPoll: afterAuto.retryCount, warningWhilePending: alertText.includes('请勿重复提交'),
          alertCountWhilePending: alertCount, secondConfirm: confirmTexts[0] || '',
          retryCountAfterSecondCancel: afterSecondCancel.retryCount,
          readyShown: readyText.includes('请核对以下理解'), alertCountAfterReady: readyAlertCount,
          finalRetryCount: finalSnap.retryCount });
      await page.close();
    }
  } finally {
    await browser.close();
    finish(results, browserLogs, OUT);
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
