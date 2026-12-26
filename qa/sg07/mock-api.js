// Synthetic isolated API for SG-07 external-send consent checks.
// In-memory only: no real database, real user data, or paid model calls.
// Logs never contain private text, attachments or keys.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OUT = process.env.SG07_OUT || '/tmp/sg07-run';
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'mock-log.txt');
fs.writeFileSync(LOG, '');
const log = (s) => { try { fs.appendFileSync(LOG, s + '\n'); } catch {} };
const state = { provider: 'mock', externalCalls: [] };
const grants = new Map();
const pending = new Map();

const users = new Map();
const sessions = new Map();
const records = new Map();
const tags = new Map();
const media = new Map();
let seq = 0;
const uid = (p) => p + (++seq).toString(16).padStart(24, '0');

function cookie(req) {
  const raw = req.headers.cookie || '';
  const m = raw.match(/(?:^|;\s*)sid=([^;]+)/);
  return m ? m[1] : '';
}
function current(req) {
  const sid = cookie(req);
  const owner = sessions.get(sid) || req.headers['x-journal-owner'] || '';
  return users.has(owner) ? users.get(owner) : null;
}
function send(res, status, body, setCookie) {
  if (res.writableEnded || res.destroyed) return;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  res.writeHead(status, headers);
  res.end(JSON.stringify(body === undefined ? {} : body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => {
      try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); }
    });
  });
}
function entry(r) {
  return {
    id: r.id, version: r.version, record_date: r.record_date, content: r.content,
    processing_status: 'ready', indexed_model: null, markdown: 'v1',
    created_at: r.created_at, updated_at: r.updated_at,
  };
}
function tagFor(owner, name, kind = 'custom', source = 'markdown') {
  for (const t of tags.values()) {
    if (t.owner === owner && t.name === name) return t;
  }
  const t = { id: uid('tag'), owner, name, kind, uses: 0, recent: null };
  tags.set(t.id, t);
  return t;
}
function markdownTags(content) {
  const clean = content.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '').replace(/\\#/g, '');
  const out = [];
  const re = /(?:^|\s)#([\w\u4e00-\u9fa5-]+)/g;
  let m;
  while ((m = re.exec(clean))) out.push(m[1]);
  return [...new Set(out)];
}
const FACT_RULES = [
  ['开心', 'emotion', '记录时感到开心'],
  ['读书', 'activity', '有读书的活动'],
  ['电影', 'activity', '有看电影的活动'],
  ['算法', 'topic', '提到学习算法'],
  ['上海', 'location', '地点与上海有关'],
  ['录取通知书', 'topic', '收到大学录取通知书'],
  ['沿海', 'location', '在沿海散步'],
  ['咖啡', 'preference', '喜欢咖啡'],
];
function extractFacts(r, grant) {
  const label = state.provider === 'mock' ? 'mock' : (grant ? state.provider : 'local');
  const out = [];
  for (const [word, kind, content] of FACT_RULES) {
    if (r.content.includes(word)) {
      out.push({
        id: uid('fact'), provider: label, source_kind: 'text', media_id: null,
        confidence: 0.9, fact_type: kind, fact_content: content,
        source_quote: word, confirmation_status: 'pending',
      });
    }
  }
  for (const a of r.attachments) {
    if (a.kind === 'image' && a.analyze) {
      out.push({
        id: uid('fact'), provider: grant ? 'vision' : label, source_kind: 'image', media_id: a.id,
        confidence: 0.7, fact_type: 'note', fact_content: '合成图片描述：窗边的一本书',
        source_quote: '合成图片描述：窗边的一本书', confirmation_status: 'pending',
      });
    }
    if (a.kind === 'audio' && a.transcript) {
      out.push({
        id: uid('fact'), provider: label, source_kind: 'audio', media_id: a.id,
        confidence: 0.85, fact_type: 'note', fact_content: '录音转写：' + a.transcript,
        source_quote: a.transcript, confirmation_status: 'pending',
      });
    }
  }
  return out;
}
function marksOf(r) {
  const out = [];
  const seen = new Set();
  for (const name of markdownTags(r.content)) {
    const t = tagFor(r.owner, name);
    const key = 'markdown:' + name;
    if (!seen.has(key)) { seen.add(key); out.push({ name, kind: t.kind, source: 'markdown' }); }
  }
  for (const m of r.marks || []) {
    const key = m.source + ':' + m.name;
    if (!seen.has(key)) { seen.add(key); out.push({ name: m.name, kind: m.kind || 'custom', source: m.source, note: m.note }); }
  }
  for (const f of r.facts) {
    if (f.confirmation_status === 'confirmed') {
      const t = tagFor(r.owner, f.fact_content, f.fact_type === 'activity' ? 'activity' : 'topic');
      const key = 'ai:' + t.name;
      if (!seen.has(key)) { seen.add(key); out.push({ name: t.name, kind: t.kind, source: 'ai', ref: f.id }); }
    }
  }
  return out;
}
function detail(r) {
  return {
    record: { ...entry(r), marks: marksOf(r), body_choices: r.body_choices || {} },
    marks: marksOf(r), attachments: r.attachments.map((a) => ({
      id: a.id, kind: a.kind, mime: a.mime, size: a.size, transcript: a.transcript,
      status: a.status || 'stored', analyze: !!a.analyze,
    })),
    facts: r.facts.map((f) => ({ ...f, user_corrected: !!f.user_corrected })),
    related: [],
  };
}
function terms(q) {
  return [...new Set((q.toLowerCase().match(/[\w\u4e00-\u9fa5]{2,}/g) || []).filter((w) => !['什么', '怎么', '有没有', '一下', '我的', '记录'].includes(w)))].slice(0, 12);
}
function confirmedFacts(r) {
  return r.facts.filter((f) => f.confirmation_status === 'confirmed' || f.confirmation_status === 'corrected');
}
function searchHits(owner, q) {
  const ws = terms(q);
  const hits = [];
  for (const r of records.values()) {
    if (r.owner !== owner) continue;
    let count = 0;
    for (const w of ws) if (r.content.toLowerCase().includes(w)) count++;
    const matched = confirmedFacts(r).filter((f) => ws.some((w) => f.fact_content.toLowerCase().includes(w) || f.source_quote.toLowerCase().includes(w)));
    if (!count && !matched.length) continue;
    const pos = Math.max(0, r.content.toLowerCase().indexOf(ws[0] || ''));
    hits.push({
      id: r.id, record_date: r.record_date, quote: r.content.slice(pos, pos + 400),
      keyword: count > 0, similarity: 0, score: count + matched.length * 0.5,
      matched_facts: matched.map((f) => ({
        id: f.id, fact_type: f.fact_type, fact_content: f.fact_content,
        source_quote: f.source_quote, user_corrected: !!f.user_corrected,
      })),
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}
function owned(r, owner) {
  return r && r.owner === owner ? r : null;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:8000');
  const p = u.pathname;
  const data = await readBody(req);
  const user = current(req);
  log(`${req.method} ${p} user=${user ? user.name : '-'}`);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/__control') {
    if (req.method === 'POST' && data.reset) {
      users.clear(); sessions.clear(); records.clear(); tags.clear(); media.clear();
      grants.clear(); pending.clear(); state.externalCalls = []; seq = 0;
    }
    if (req.method === 'POST' && data.provider) {
      state.provider = String(data.provider);
      log(`CONTROL provider=${state.provider}`);
    }
    return send(res, 200, {
      provider: state.provider, users: users.size, records: records.size,
      tags: tags.size, media: media.size, grants: grants.size, pending: pending.size,
      externalCalls: state.externalCalls,
    });
  }
  if (p === '/__dump') {
    return send(res, 200, [...records.values()].map((r) => ({
      id: r.id, owner: r.owner, version: r.version, record_date: r.record_date,
      content: r.content, marks: marksOf(r), facts: r.facts.length, attachments: r.attachments.length,
    })));
  }
  if (p === '/mode') return send(res, 200, { provider: state.provider, semantic: false });
  if (p === '/media-capabilities') return send(res, 200, { image: true, audio: true, host: 'synthetic', provider: state.provider });
  if (p === '/me') return send(res, 200, user ? { id: user.id, name: user.name } : null);
  if (p === '/register' || p === '/login') {
    const name = String(data.name || '').trim();
    if (!name || !data.password) return send(res, 422, { detail: '请填写用户名和密码' });
    let u0 = [...users.values()].find((x) => x.name === name);
    if (p === '/register') {
      if (u0) return send(res, 409, { detail: '用户名已存在' });
      u0 = { id: uid('user'), name, password: data.password };
      users.set(u0.id, u0);
    } else if (!u0 || u0.password !== data.password) {
      return send(res, 401, { detail: '用户名或密码不正确' });
    }
    const sid = uid('sid');
    sessions.set(sid, u0.id);
    return send(res, 200, { id: u0.id, name: u0.name }, `sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  }
  if (p === '/logout') { sessions.delete(cookie(req)); return send(res, 200, { ok: true }, 'sid=; Path=/; Max-Age=0'); }
  if (!user) return send(res, 401, { detail: '请先登录' });
  const owner = user.id;

  if (p === '/consent/preview' && req.method === 'POST') {
    const meta = scopeMeta(data, owner);
    if (state.provider !== 'mock') pending.set(meta.descriptor, { owner, provider: state.provider, recipient: recipient(), purposes: meta.purposes });
    return send(res, 200, {
      required: state.provider !== 'mock',
      provider: state.provider,
      purpose: PURPOSE_TEXT[data.operation] || '整理信息',
      data_types: meta.types,
      history_scope: meta.scope,
      descriptor: meta.descriptor,
      purposes: meta.purposes,
      display: meta.display,
    });
  }
  if (p === '/consent' && req.method === 'POST') {
    const p0 = pending.get(data.descriptor);
    if (!p0 || p0.owner !== owner || p0.provider !== state.provider || p0.recipient !== recipient() || state.provider === 'mock')
      return send(res, 409, { detail: '发送范围已变化，请重新确认' });
    pending.delete(data.descriptor); // one preview can issue exactly one token
    const token = 'tk' + crypto.randomBytes(12).toString('hex');
    grants.set(token, { owner, provider: state.provider, descriptor: data.descriptor, recipient: p0.recipient, purposes: p0.purposes, expires: Date.now() + 300000 });
    log(`CONSENT-ISSUE descriptor=${data.descriptor.slice(0, 8)}`);
    return send(res, 200, { token, descriptor: data.descriptor });
  }

  if (p === '/consent/revoke' && req.method === 'POST') {
    const g = grants.get(data.token);
    if (g && g.owner === owner) grants.delete(data.token);
    return send(res, 200, { ok: true });
  }
  if (p === '/tags' && req.method === 'GET') {
    return send(res, 200, [...tags.values()].filter((t) => t.owner === owner).map((t) => ({
      id: t.id, name: t.name, kind: t.kind, uses: t.uses, recent: t.recent,
    })));
  }
  if (p === '/tags' && req.method === 'POST') {
    const t = tagFor(owner, String(data.name || '').trim(), data.kind || 'custom', 'manual');
    t.kind = data.kind || t.kind;
    return send(res, 200, { id: t.id, name: t.name, kind: t.kind, uses: t.uses, recent: t.recent });
  }
  const tagEdit = p.match(/^\/tags\/([^/]+)(?:\/merge\/([^/]+))?$/);
  if (tagEdit) {
    const t = tags.get(tagEdit[1]);
    if (!t || t.owner !== owner) return send(res, 404, { detail: '标签不存在' });
    if (tagEdit[2]) {
      const dest = tags.get(tagEdit[2]);
      if (!dest || dest.owner !== owner) return send(res, 404, { detail: '目标标签不存在' });
      for (const r of records.values()) {
        if (r.owner !== owner) continue;
        r.marks = r.marks.map((m) => (m.name === t.name ? { ...m, name: dest.name, kind: dest.kind } : m));
      }
      tags.delete(t.id);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE') {
      for (const r of records.values()) if (r.owner === owner) r.marks = r.marks.filter((m) => m.name !== t.name);
      tags.delete(t.id);
      return send(res, 200, { ok: true });
    }
    t.name = String(data.name || t.name).trim();
    t.kind = data.kind || t.kind;
    return send(res, 200, { id: t.id, name: t.name, kind: t.kind, uses: t.uses, recent: t.recent });
  }
  if (p === '/records' && req.method === 'GET') {
    return send(res, 200, [...records.values()].filter((r) => r.owner === owner)
      .sort((a, b) => b.record_date.localeCompare(a.record_date) || b.created_at.localeCompare(a.created_at))
      .map(entry));
  }
  if (p === '/archive' && req.method === 'POST') {
    const offset = data.offset || 0;
    const all = [...records.values()].filter((r) => r.owner === owner)
      .sort((a, b) => b.record_date.localeCompare(a.record_date) || b.created_at.localeCompare(a.created_at));
    const ws = terms(data.q || '');
    const filtered = all.filter((r) => {
      if (ws.length && !ws.some((w) => r.content.toLowerCase().includes(w))) return false;
      if (data.start && r.record_date < data.start) return false;
      if (data.end && r.record_date > data.end) return false;
      if (data.calendar && data.day && r.record_date !== data.day) return false;
      if (data.tag_ids?.length) {
        const names = data.tag_ids.map((id) => tags.get(id)?.name).filter(Boolean);
        if (!names.length || !marksOf(r).some((m) => names.includes(m.name))) return false;
      }
      return true;
    });
    const days = {};
    for (const r of filtered) days[r.record_date] = (days[r.record_date] || 0) + 1;
    return send(res, 200, { items: filtered.slice(offset, offset + 30).map(entry), more: offset + 30 < filtered.length, days });
  }
  if (p === '/archive/tags' && req.method === 'POST') {
    const labels = {};
    for (const id of data.ids || []) {
      const r = owned(records.get(id), owner);
      labels[id] = r ? [...new Set(marksOf(r).map((m) => m.name))] : [];
    }
    return send(res, 200, { labels });
  }
  if (p === '/records' && req.method === 'POST') {
    const grant = consumeGrant(req, owner, {
      operation: 'analyze', content: data.content, record_date: data.record_date,
      attachments: data.attachments || [],
    });
    external('analyze', grant, owner);
    const atts = [];
    for (const a of data.attachments || []) {
      const rec = {
        id: a.id || uid('media'), kind: a.kind, mime: a.mime || (a.kind === 'image' ? 'image/png' : 'audio/wav'),
        size: a.size || 128, transcript: a.transcript || '', status: 'stored', analyze: !!a.analyze,
      };
      if (a.data) media.set(rec.id, { mime: rec.mime, data: Buffer.from(a.data, 'base64') });
      atts.push(rec);
    }
    const now = new Date().toISOString();
    const r = {
      id: uid('rec'), owner, version: 'v1', content: String(data.content || ''),
      record_date: data.record_date, created_at: now, updated_at: now,
      marks: data.marks || [], body_choices: data.body_choices || {}, attachments: atts, facts: [],
    };
    r.facts = extractFacts(r, grant);
    records.set(r.id, r);
    for (const m of marksOf(r)) if (m.source !== 'ai') tagFor(owner, m.name, m.kind, m.source).uses++;
    return send(res, 200, entry(r));
  }
  const recMatch = p.match(/^\/records\/([^/]+)(?:\/(retry|confirm|facts\/[^/]+))?$/);
  if (recMatch) {
    const r = owned(records.get(recMatch[1]), owner);
    if (!r) return send(res, 404, { detail: '记录不存在' });
    const action = recMatch[2];
    if (!action && req.method === 'GET') return send(res, 200, detail(r));
    if (!action && req.method === 'PUT') {
      if (data.version && data.version !== r.version) return send(res, 409, { detail: '记录已更新，请重新打开' });
      const grant = consumeGrant(req, owner, {
        operation: 'analyze', content: data.content, record_date: data.record_date,
        attachments: data.attachments || [], record_id: r.id, version: data.version,
      });
      external('analyze', grant, owner);
      r.content = String(data.content ?? r.content);
      r.record_date = data.record_date || r.record_date;
      r.marks = data.marks || r.marks;
      r.body_choices = data.body_choices || r.body_choices;
      if (Array.isArray(data.attachments)) {
        r.attachments = data.attachments.map((a) => {
          const old = r.attachments.find((x) => x.id === a.id) || {};
          return { ...old, ...a, status: 'stored' };
        });
      }
      r.version = 'v' + (Number(r.version.slice(1)) + 1);
      r.updated_at = new Date().toISOString();
      r.facts = extractFacts(r);
      return send(res, 200, entry(r));
    }
    if (!action && req.method === 'DELETE') { records.delete(r.id); return send(res, 200, { ok: true }); }
    if (action === 'retry' && req.method === 'POST') {
      const grant = consumeGrant(req, owner, { operation: 'reprocess', record_id: r.id });
      external('reprocess', grant, owner);
      r.facts = extractFacts(r, grant); return send(res, 200, { ok: true });
    }
    if (action === 'confirm' && req.method === 'POST') {
      for (const item of data || []) {
        const f = r.facts.find((x) => x.id === item.id);
        if (f && f.confirmation_status === 'pending') f.confirmation_status = 'confirmed';
      }
      return send(res, 200, { ok: true });
    }
    const factMatch = action?.match(/^facts\/([^/]+)$/);
    if (factMatch && req.method === 'PATCH') {
      const f = r.facts.find((x) => x.id === factMatch[1]);
      if (!f) return send(res, 404, { detail: '记忆不存在' });
      if (data.expected_status && data.expected_status !== f.confirmation_status) return send(res, 409, { detail: '记忆状态已变化' });
      if (data.expected_content && data.expected_content !== f.fact_content) return send(res, 409, { detail: '记忆内容已变化' });
      if (data.content !== undefined) {
        if (!String(data.content).trim()) return send(res, 422, { detail: '修改后的记忆不能为空' });
        f.fact_content = String(data.content).trim();
      }
      f.confirmation_status = data.status;
      if (data.content !== undefined || data.kind) f.user_corrected = true;
      if (data.kind) f.fact_type = data.kind;
      return send(res, 200, { ok: true });
    }
  }
  if (p.startsWith('/media/')) {
    const m = media.get(p.split('/').pop());
    if (!m || !rOwnerHasMedia(owner, p.split('/').pop())) return send(res, 404, { detail: '附件不存在' });
    res.writeHead(200, { 'Content-Type': m.mime, 'Cache-Control': 'no-store' });
    return res.end(m.data);
  }
  if (p === '/memories' && req.method === 'POST') {
    let items = [];
    for (const r of records.values()) {
      if (r.owner !== owner) continue;
      for (const f of r.facts) {
        if (data.status && f.confirmation_status !== data.status) continue;
        if (data.kind && f.fact_type !== data.kind) continue;
        if (data.q && !(f.fact_content + f.source_quote + r.content).toLowerCase().includes(data.q.toLowerCase())) continue;
        items.push({ ...f, record_id: r.id, record_date: r.record_date, record_content: r.content });
      }
    }
    items.sort((a, b) => b.record_date.localeCompare(a.record_date));
    const offset = data.offset || 0;
    return send(res, 200, { items: items.slice(offset, offset + 20), more: offset + 20 < items.length });
  }
  if (p === '/search' && req.method === 'POST') {
    const mode = data.mode || 'hybrid';
    if (mode === 'semantic') return send(res, 503, { detail: '向量模型不可用，请检查本地模型或使用关键词' });
    return send(res, 200, { results: searchHits(owner, data.q || ''), degraded: mode === 'hybrid', earliest: false, changes: false });
  }
  if (p === '/chat' && req.method === 'POST') {
    const grant = consumeGrant(req, owner, { operation: 'answer', q: data.q || '' });
    external('answer', grant, owner);
    const hits = searchHits(owner, data.q || '');
    if (!hits.length) {
      return send(res, 200, {
        id: uid('ans'), message: '没有找到与这个问题相关的原文依据，我不能给出确定结论。',
        sources: [], interpretation: '', degraded: false, provider: state.provider === 'mock' ? 'mock' : (grant ? state.provider : 'local'),
      });
    }
    const sources = [];
    for (const h of hits.slice(0, 5)) {
      for (const f of h.matched_facts) {
        sources.push({
          id: h.id, record_date: h.record_date, quote: f.fact_content, keyword: true,
          similarity: 0, source_type: 'fact', fact_id: f.id, fact_type: f.fact_type,
          user_corrected: f.user_corrected, source_quote: f.source_quote,
        });
      }
      sources.push({ ...h, source_type: 'record' });
    }
    return send(res, 200, {
      id: uid('ans'),
      message: '以下回答仅依据你已保存的原文与已确认记忆，请点击引用核对：\n' + hits.slice(0, 3).map((h) => '· ' + h.quote).join('\n'),
      sources, interpretation: '以上为基于原文线索的整理，仅供参考。', degraded: false, provider: state.provider === 'mock' ? 'mock' : (grant ? state.provider : 'local'),
    });
  }
  if (p === '/feedback' && req.method === 'POST') return send(res, 200, { ok: true });
  return send(res, 404, { detail: 'synthetic mock: unknown route' });
}).listen(8000, '127.0.0.1', () => console.log('SG07 synthetic mock API on 127.0.0.1:8000'));

function rOwnerHasMedia(owner, id) {
  for (const r of records.values()) if (r.owner === owner && r.attachments.some((a) => a.id === id)) return true;
  return false;
}

const PURPOSE_TEXT = {
  analyze: '整理正文线索并识别本次附件',
  reprocess: '重新处理本条记录及待处理附件',
  answer: '依据历史片段回答问题',
};

// Descriptor contains ids/counts/digests only: no private text, no keys.
function fp(provider, operation, parts) {
  return crypto.createHash('sha256')
    .update(provider + '|' + operation + '|' + [...new Set(parts)].sort().join('|'))
    .digest('hex').slice(0, 32);
}
function recipient() {
  return dig(state.provider + '|deepseek-flash|synthetic-media|synthetic-vision|synthetic-audio');
}
function dig(x) {
  return crypto.createHash('sha256').update(String(x || '')).digest('hex').slice(0, 32);
}
const PURPOSE_LABEL = { analyze: '正文线索整理', vision: '图片识别', transcription: '录音转写', answer: '依据历史片段生成回答' };
// Scope digest mirrors the backend: content, record version, attachment bytes,
// recognition purposes, history citations and real recipient services.
function scopeMeta(scope, owner) {
  const op = scope.operation || 'analyze';
  const parts = ['recipient:' + recipient()], types = [], purposes = new Set();
  const attachments = [], history = [];
  let content = '', question = '', text = '仅本次输入';
  if (op === 'analyze') {
    content = String(scope.content || '');
    parts.push('record_date:' + dig(scope.record_date));
    if (content.trim()) { types.push('正文'); purposes.add('analyze'); parts.push('content:' + dig(content)); }
    for (const a of scope.attachments || []) {
      const blob = a.data || (media.has(a.id) ? media.get(a.id).data.toString('base64') : '');
      const d = dig(blob + '|' + (a.transcript || ''));
      parts.push(`att:${a.id}:${a.kind}:${!!a.analyze}:${d}`);
      attachments.push({ id: a.id, kind: a.kind === 'image' ? '图片' : '录音', digest: d.slice(0, 12), recognize: !!a.analyze, bytes: blob.length, transcript: a.transcript || '' });
      if (a.analyze) {
        types.push(a.kind === 'image' ? '图片' : '录音');
        purposes.add(a.kind === 'image' ? 'vision' : 'transcription');
      }
    }
    if (scope.record_id) parts.push(`record:${scope.record_id}:${scope.version || ''}`);
    text = '本次正文与附件，不含其他历史记录';
  } else if (op === 'reprocess') {
    const r = owned(records.get(scope.record_id), owner);
    content = r ? r.content : '';
    parts.push(`record:${scope.record_id}:${r ? r.version : ''}`, 'content:' + dig(content));
    purposes.add('analyze'); types.push('正文');
    const atts = r ? r.attachments : [];
    for (const a of atts) {
      const blob = media.has(a.id) ? media.get(a.id).data.toString('base64') : '';
      const d = dig(blob + '|' + (a.transcript || ''));
      parts.push(`att:${a.id}:${a.kind}:${d}`);
      attachments.push({ id: a.id, kind: a.kind === 'image' ? '图片' : '录音', digest: d.slice(0, 12), recognize: true, bytes: blob.length, transcript: a.transcript || '' });
      types.push(a.kind === 'image' ? '图片' : '录音');
      purposes.add(a.kind === 'image' ? 'vision' : 'transcription');
    }
    text = `本条记录及 ${atts.length} 个待处理附件`;
  } else {
    question = String(scope.q || '');
    parts.push('q:' + dig(question)); purposes.add('answer');
    const top = searchHits(owner, question).slice(0, 6);
    for (const h of top) {
      parts.push(`hist:${h.id}:v1:${dig(h.quote)}`);
      const facts = h.matched_facts.map((f) => {
        parts.push(`fact:${f.id}:${dig(f.fact_content)}`);
        return { content: f.fact_content, confirmed: true };
      });
      history.push({ record_date: h.record_date, quote: h.quote, facts });
    }
    text = `最多 ${top.length} 条历史记录片段及其已确认记忆`;
    types.push('当前问题', '历史片段', '已确认记忆');
  }
  const sorted = [...purposes].sort();
  for (const p of sorted) parts.push('purpose:' + p);
  return {
    types, scope: text, purposes: sorted,
    display: {
      content, question, attachments, history,
      text_service: state.provider + ' / deepseek-flash',
      media_service: 'synthetic-media / 图片:synthetic-vision / 录音:synthetic-audio',
      purposes: sorted.map((x) => PURPOSE_LABEL[x]),
    },
    descriptor: fp(state.provider, op, parts),
  };
}
function consumeGrant(req, owner, scope) {
  const token = req.headers['x-external-consent'];
  if (!token) return null;
  const grant = grants.get(token);
  grants.delete(token); // one-shot: duplicate submissions cannot be billed twice
  if (!grant || grant.owner !== owner || grant.expires < Date.now()) return null;
  if (grant.provider !== state.provider || grant.recipient !== recipient()) return null;
  const meta = scopeMeta(scope, owner);
  if (grant.descriptor !== meta.descriptor) return null; // any content/scope change
  return grant;
}
function external(operation, grant, owner) {
  if (!grant) return;
  state.externalCalls.push({ operation, provider: state.provider, descriptor: grant.descriptor });
  log(`EXTERNAL ${operation} provider=${state.provider} descriptor=${grant.descriptor.slice(0, 8)}`);
}
