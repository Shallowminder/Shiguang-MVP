// Isolated synthetic mock API for SG-01 verification. No real database or model calls.
// Fixture only: never point this at real user data or a paid provider.
const http = require('http');
const fs = require('fs');
const path = require('path');

const OUT = process.env.SG01_OUT || '/tmp/sg01-tools';
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'log.txt');

const RID = 'synth00000000000000000000000001';
const FID = 'synthfact000000000000000000000001';
const OWNER = 'synthowner0000000000000000000001';
const MEDIA = 'synthmedia00000000000000000000001';

const defaults = {
  detailMode: 'persistent-pending', // persistent-pending | slow | network-error | hang | hang-after | attachment-failed | recover-after-retry
  pendingKind: 'record', // record | attachment
  slowMs: 0,
  hangAtGet: 0, // when detailMode='hang-after', GET #hangAtGet never responds
  version: 'v1',
  processingStatus: 'pending',
  attachmentStatus: 'pending',
  factStatus: 'confirmed',
  retryMode: 'normal', // normal | hang
  retryCount: 0,
  retryTimes: [],
  retryAbortCount: 0,
  retryAbortTimes: [],
  getCount: 0,
  getTimes: [],
  getAbortTimes: [],
  abortCount: 0,
  confirmCount: 0,
  recoverAfterRetry: false,
};
const state = { ...defaults };

function snapshot() {
  return { ...state, getTimes: state.getTimes.map((t) => Number(t.toFixed(1))) };
}
function reset(body = {}) {
  Object.assign(state, structuredClone(defaults), body);
  return snapshot();
}
function log(line) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Harness logging must never break the synthetic server.
  }
}
function detailPayload() {
  const recordStatus = state.pendingKind === 'record'
    ? state.processingStatus
    : (state.processingStatus === 'pending' ? 'ready' : state.processingStatus);
  const attachmentStatus = state.pendingKind === 'attachment'
    ? state.attachmentStatus
    : (state.attachmentStatus === 'pending' ? 'stored' : state.attachmentStatus);
  return {
    record: {
      id: RID,
      user_id: OWNER,
      version: state.version,
      content: '合成测试日记正文',
      record_date: '2026-12-25',
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
      processing_status: recordStatus,
      indexed_model: null,
      markdown: null,
    },
    facts: [
      {
        id: FID,
        provider: 'mock',
        source_kind: 'text',
        media_id: null,
        fact_type: 'note',
        fact_content: '合成已确认记忆',
        source_quote: '合成测试',
        confidence: 0.9,
        confirmation_status: state.factStatus,
        user_corrected: false,
      },
    ],
    marks: [],
    attachments: [
      {
        id: MEDIA,
        kind: 'audio',
        mime: 'audio/wav',
        transcript: '合成转写',
        status: attachmentStatus,
        size: 128,
      },
    ],
    related: [],
  };
}
function send(res, code, body, extraHeaders = {}) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Cache-Control': 'private, no-store',
    ...extraHeaders,
  });
  res.end(data);
}

// 0.16s of 8-bit mono silence so <audio src="/api/media/..."> loads without 404 noise.
function silentWav() {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + 160, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(160, 40);
  return Buffer.concat([header, Buffer.alloc(160, 128)]);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:8000');
  const pathname = url.pathname;
  req.on('aborted', () => { state.abortCount++; });

  if (pathname === '/__control' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      if (body.action === 'reset') send(res, 200, reset(body.state || {}));
      else if (body.action === 'complete') {
        // Backend finishes processing on its own, without any /retry call.
        state.processingStatus = 'ready';
        state.attachmentStatus = 'ready';
        state.version = 'v2-auto-' + state.getCount;
        log(`CONTROL complete (no /retry) version=${state.version}`);
        send(res, 200, snapshot());
      } else send(res, 200, snapshot());
    });
    return;
  }
  if (pathname === '/__control' && req.method === 'GET') return send(res, 200, snapshot());
  if (pathname === '/__log') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '');
    return;
  }
  if (pathname === '/mode') return send(res, 200, { provider: 'mock' });
  if (pathname === '/me') return send(res, 200, { name: 'sg01-synth', id: OWNER });
  if (pathname === '/media-capabilities') return send(res, 200, { image: false, audio: false, host: null, provider: 'mock' });
  if (pathname === '/tags') return send(res, 200, []);
  if (pathname === '/records' && req.method === 'GET') return send(res, 200, [detailPayload().record]);
  if (pathname === '/records/' + RID && req.method === 'GET') {
    state.getCount++;
    state.getTimes.push(Date.now() / 1000);
    const getNo = state.getCount;
    log(`GET ${pathname} #${getNo} mode=${state.detailMode} pending=${state.pendingKind}`);
    res.on('close', () => {
      if (!res.writableEnded) {
        state.getAbortTimes.push(Date.now() / 1000);
        log(`GET #${getNo} aborted by client`);
      }
    });
    if (state.detailMode === 'network-error') return send(res, 503, { detail: '模拟网络中断' });
    // Never respond; client must abort on its own timeout.
    if (state.detailMode === 'hang' ||
        (state.detailMode === 'hang-after' && getNo === state.hangAtGet)) return;
    const delay = state.detailMode === 'slow' ? state.slowMs : 0;
    setTimeout(() => {
      if (res.writableEnded || res.destroyed) return;
      send(res, 200, detailPayload());
    }, delay);
    return;
  }
  if (pathname === '/records/' + RID + '/retry' && req.method === 'POST') {
    state.retryCount++;
    state.retryTimes.push(Date.now() / 1000);
    const retryNo = state.retryCount;
    log(`POST /retry #${retryNo} mode=${state.retryMode}`);
    res.on('close', () => {
      if (!res.writableEnded) {
        state.retryAbortCount++;
        state.retryAbortTimes.push(Date.now() / 1000);
        log(`POST /retry #${retryNo} aborted by client`);
      }
    });
    if (state.retryMode === 'hang') return; // Client must abort on its own timeout.
    if (state.recoverAfterRetry) {
      state.version = 'v2-' + state.retryCount;
      state.processingStatus = 'ready';
      state.attachmentStatus = 'ready';
    }
    return send(res, 200, { ok: true });
  }
  if (pathname === '/records/' + RID + '/confirm' && req.method === 'POST') {
    state.confirmCount++;
    state.factStatus = 'confirmed';
    return send(res, 200, { ok: true });
  }
  if (pathname === '/records/' + RID + '/facts/' + FID && req.method === 'PATCH') {
    state.confirmCount++;
    state.factStatus = 'confirmed';
    return send(res, 200, { ok: true });
  }
  // Next.js rewrites /api/:path* -> http://127.0.0.1:8000/:path* (no /api prefix here).
  if (pathname === '/media/' + MEDIA) {
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' });
    return res.end(silentWav());
  }
  send(res, 404, { detail: 'synth not found: ' + pathname });
});

server.listen(8000, '127.0.0.1', () => console.log('SG-01 synthetic mock API on 127.0.0.1:8000'));
