// /api/daily — 商品每日收盤（金銀比、裂解價差的一年統計用）
//
// GET  /api/daily?keys=XAU,XAG        → { keys: { XAU: [["2026-12-14", 3666.53], ...], ... } }（近 3 年）
// POST /api/daily（需 Authorization: Bearer <PUSH_TOKEN>）
//      body: { rows: [[key, "YYYY-MM-DD", close], ...] }  同 key+日期 覆蓋（當天的 K 棒會隨盤中更新）
//
// 資料表不存在時自動建立，不用另外到 D1 主控台執行 SQL。

const KEY_RE = /^[A-Z][A-Z0-9_]{1,15}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 3000;
const MAX_KEYS = 8;
const DAYS = 3 * 365 + 35;   // 三年統計 + 緩衝

const CREATE = `CREATE TABLE IF NOT EXISTS daily_close (
  key   TEXT NOT NULL,
  date  TEXT NOT NULL,
  close REAL NOT NULL,
  PRIMARY KEY (key, date)
)`;

function json(data, status = 200, cache = 'no-store') {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'DB not configured' }, 503);
  const url = new URL(request.url);
  const keys = [...new Set((url.searchParams.get('keys') || '').toUpperCase().split(',').map(s => s.trim()))]
    .filter(k => KEY_RE.test(k)).slice(0, MAX_KEYS);
  if (!keys.length) return json({ error: 'keys required' }, 400);

  const from = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const out = {};
  for (const k of keys) out[k] = [];
  try {
    const res = await env.DB.batch(keys.map(k =>
      env.DB.prepare('SELECT date, close FROM daily_close WHERE key = ?1 AND date >= ?2 ORDER BY date').bind(k, from)));
    keys.forEach((k, i) => { out[k] = res[i].results.map(r => [r.date, r.close]); });
  } catch (e) {
    if (!/no such table/i.test(String(e))) throw e;   // 還沒有人推送過 → 回傳空資料
  }
  return json({ keys: out }, 200, 'public, max-age=300');
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.PUSH_TOKEN) return json({ error: 'not configured' }, 503);
  if (!sameToken(request.headers.get('Authorization') || '', `Bearer ${env.PUSH_TOKEN}`)) return json({ error: 'unauthorized' }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length > MAX_ROWS) return json({ error: 'too many rows' }, 400);
  for (const r of rows) {
    if (!Array.isArray(r) || !KEY_RE.test(r[0]) || !DATE_RE.test(r[1]) || !(Number(r[2]) > 0))
      return json({ error: 'bad row', row: r }, 400);
  }

  const db = env.DB;
  await db.prepare(CREATE).run();
  const per = 33;   // 每列 3 個參數，D1 每個 SQL 最多 100 個參數
  const stmts = [];
  for (let i = 0; i < rows.length; i += per) {
    const part = rows.slice(i, i + per);
    const values = part.map((_, j) => `(?${j * 3 + 1},?${j * 3 + 2},?${j * 3 + 3})`).join(',');
    stmts.push(db.prepare(`INSERT INTO daily_close (key, date, close) VALUES ${values}
      ON CONFLICT(key, date) DO UPDATE SET close = excluded.close`).bind(...part.flatMap(r => [r[0], r[1], Number(r[2])])));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return json({ ok: true, rows: rows.length });
}
