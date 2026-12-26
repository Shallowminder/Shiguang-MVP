// Synthetic isolated API for SG-03 archive label batching. No real data.
const http = require('http');
const fs = require('fs');
const path = require('path');
const OUT = process.env.SG03_OUT || '/tmp/sg03-run';
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'log.txt');
fs.writeFileSync(LOG, '');
const log = (s) => { try { fs.appendFileSync(LOG, s + '\n'); } catch {} };

const state = {
  total: 20, delayMs: 0, failNext: 0, meId: 'owner-a',
  archive: 0, batch: 0, getDetail: 0, batchIds: [],
};
const rid = (i) => (i + 1).toString(16).padStart(32, '0');
function marksFor(owner, i) {
  if (owner === 'owner-b') {
    return i < 5 ? [{ id: 'b' + i, name: '账号B标签' + i, kind: 'topic', source: 'manual' }] : [];
  }
  if (i < 3) return [ // multi-source duplicate name + manual
    { id: 't1', name: '雨天', kind: 'topic', source: 'module' },
    { id: 't2', name: '雨天', kind: 'custom', source: 'manual' },
    { id: 't3', name: '散步', kind: 'activity', source: 'manual' },
  ];
  if (i === 3) return [{ id: 't4', name: '晴天', kind: 'weather', source: 'manual' }]; // renamed
  if (i === 4) return [{ id: 't5', name: '晴雨', kind: 'weather', source: 'manual' }]; // merged
  if (i === 5) return []; // deleted
  if (i === 6) return ['甲', '乙', '丙', '丁', '戊'].map((n, k) => ({ id: 't' + n, name: n, kind: 'topic', source: 'module' }));
  return [];
}
const labelsFor = (owner, i) => [...new Set(marksFor(owner, i).map((m) => m.name))];
function record(i) {
  return {
    id: rid(i), version: 'v1', record_date: '2026-12-20',
    content: '合成记录 ' + i, processing_status: 'ready',
    indexed_model: null, created_at: '2026-12-20T10:00:00+00:00',
  };
}
function send(res, status, body) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:8000');
  const owner = req.headers['x-journal-owner'] || state.meId;
  let body = '';
  req.on('data', (c) => body += c);
  req.on('end', () => {
    let data = {};
    try { data = body ? JSON.parse(body) : {}; } catch {}
    const p = u.pathname;
    log(`${req.method} ${p} owner=${owner} body=${body.slice(0, 180)}`);
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/__control') {
      if (req.method === 'POST') {
        const { reset, ...patch } = data;
        Object.assign(state, patch);
        if (reset) Object.assign(state, { archive: 0, batch: 0, getDetail: 0, batchIds: [] });
      }
      return send(res, 200, { ...state });
    }
    if (p === '/mode') return send(res, 200, { provider: 'mock' });
    if (p === '/me') return send(res, 200, { id: state.meId, name: '合成用户' });
    if (p === '/tags') return send(res, 200, []);
    if (p === '/records' && req.method === 'GET') return send(res, 200, []);
    if (p === '/archive' && req.method === 'POST') {
      state.archive++;
      const offset = data.offset || 0;
      const items = Array.from({ length: Math.min(30, Math.max(0, state.total - offset)) }, (_, k) => record(offset + k));
      return send(res, 200, { items, more: state.total > offset + 30, days: {} });
    }
    if (p === '/archive/tags' && req.method === 'POST') {
      state.batch++;
      const ids = Array.isArray(data.ids) ? data.ids : [];
      state.batchIds = ids;
      if (state.failNext > 0) { state.failNext--; return send(res, 503, { detail: '模拟标签批量请求失败' }); }
      const labels = {};
      for (const id of ids) {
        const m = /^([0-9a-f]{32})$/.exec(id);
        labels[id] = m ? labelsFor(owner, parseInt(m[1], 16) - 1) : [];
      }
      const reply = () => send(res, 200, { labels });
      if (state.delayMs > 0) setTimeout(reply, state.delayMs);
      else reply();
      return;
    }
    if (p.startsWith('/records/') && req.method === 'GET') {
      state.getDetail++;
      const id = p.slice('/records/'.length);
      const m = /^([0-9a-f]{32})$/.exec(id);
      const i = m ? parseInt(m[1], 16) - 1 : 0;
      return send(res, 200, { record: record(i), facts: [], marks: marksFor(owner, i), attachments: [], related: [] });
    }
    if (p === '/media-capabilities') return send(res, 200, {});
    return send(res, 404, { detail: 'not found' });
  });
}).listen(8000, '127.0.0.1', () => console.log('SG03 mock listening 8000'));
