// /api/quotes — Cloudflare Pages Function
//
// GET  → 回傳最新報價 { quotes: { XAU: {bid, ask, mid, ts}, ... }, server_ts }
// POST → 本機 MT5 推送器寫入（需 Authorization: Bearer <PUSH_TOKEN>）
//        body: { latest: [{symbol, bid, ask, ts}], history: [{symbol, bid, ask, ts}] }
//
// 需要的 Cloudflare 設定：D1 資料庫綁定名稱 DB、環境變數（加密）PUSH_TOKEN

const SYMBOL_RE = /^[A-Z0-9_]{1,24}$/;
const SNAP_SEC = 600; // 歷史快照時間對齊到 10 分鐘

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > 50) return null;
  const out = [];
  for (const r of rows) {
    if (!r || !SYMBOL_RE.test(r.symbol)) return null;
    const bid = Number(r.bid), ask = Number(r.ask), ts = Math.floor(Number(r.ts));
    if (!(bid > 0) || !(ask > 0) || !Number.isFinite(bid) || !Number.isFinite(ask) || !(ts > 0)) return null;
    out.push({ symbol: r.symbol, bid, ask, ts });
  }
  return out;
}

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: 'DB not configured' }, 503);
  const { results } = await env.DB.prepare('SELECT symbol, bid, ask, ts FROM latest').all();
  const quotes = {};
  for (const r of results) quotes[r.symbol] = { bid: r.bid, ask: r.ask, mid: (r.bid + r.ask) / 2, ts: r.ts };
  return json({ quotes, server_ts: Math.floor(Date.now() / 1000) });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.PUSH_TOKEN) return json({ error: 'not configured' }, 503);
  const auth = request.headers.get('Authorization') || '';
  if (!sameToken(auth, `Bearer ${env.PUSH_TOKEN}`)) return json({ error: 'unauthorized' }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const latest = validRows(body.latest || []);
  const history = validRows(body.history || []);
  if (!latest || !history) return json({ error: 'bad rows' }, 400);

  const stmts = [];
  const up = env.DB.prepare(
    `INSERT INTO latest (symbol, bid, ask, ts) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(symbol) DO UPDATE SET bid = excluded.bid, ask = excluded.ask, ts = excluded.ts`
  );
  for (const r of latest) stmts.push(up.bind(r.symbol, r.bid, r.ask, r.ts));
  const ins = env.DB.prepare('INSERT OR IGNORE INTO history (ts, symbol, bid, ask) VALUES (?1, ?2, ?3, ?4)');
  for (const r of history) stmts.push(ins.bind(r.ts - (r.ts % SNAP_SEC), r.symbol, r.bid, r.ask));
  if (stmts.length) await env.DB.batch(stmts);

  return json({ ok: true, latest: latest.length, history: history.length });
}
