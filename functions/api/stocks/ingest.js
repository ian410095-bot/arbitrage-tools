// POST /api/stocks/ingest — 本機推送程式上傳台股資料（需 Authorization: Bearer <PUSH_TOKEN>）
// body: {
//   stocks:  [[code, name, market], ...]              // 名稱有變動的才送
//   monthly: [[code, "YYYY-MM", {"DD": close, ...}], ...] // 與既有月份資料合併（json_patch）
//   events:  [[code, "YYYY-MM-DD", kind, factor], ...]
// }
// 每個 SQL 最多 100 個參數（D1 限制），所以分批組成多列 INSERT

const CODE_RE = /^[0-9A-Z]{4,6}$/;
const YM_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 3000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function chunks(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function multiInsert(db, head, cols, tail, rows) {
  const per = Math.floor(100 / cols);
  return chunks(rows, per).map(part => {
    const values = part.map((_, i) => '(' + Array.from({ length: cols }, (_, j) => '?' + (i * cols + j + 1)).join(',') + ')').join(',');
    return db.prepare(`${head} VALUES ${values} ${tail}`).bind(...part.flat());
  });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.PUSH_TOKEN) return json({ error: 'not configured' }, 503);
  if (!sameToken(request.headers.get('Authorization') || '', `Bearer ${env.PUSH_TOKEN}`)) return json({ error: 'unauthorized' }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const stocks = Array.isArray(body.stocks) ? body.stocks : [];
  const monthly = Array.isArray(body.monthly) ? body.monthly : [];
  const events = Array.isArray(body.events) ? body.events : [];
  if (stocks.length + monthly.length + events.length > MAX_ROWS) return json({ error: 'too many rows' }, 400);

  for (const s of stocks) {
    if (!Array.isArray(s) || !CODE_RE.test(s[0]) || typeof s[1] !== 'string' || s[1].length > 40 || !['TWSE', 'TPEx'].includes(s[2]))
      return json({ error: 'bad stock row', row: s }, 400);
  }
  const monthRows = [];
  for (const m of monthly) {
    if (!Array.isArray(m) || !CODE_RE.test(m[0]) || !YM_RE.test(m[1]) || typeof m[2] !== 'object' || m[2] === null)
      return json({ error: 'bad monthly row', row: m }, 400);
    const clean = {};
    for (const [dd, v] of Object.entries(m[2])) {
      if (!/^\d{2}$/.test(dd) || !(Number(v) > 0)) return json({ error: 'bad monthly value', row: m[0] }, 400);
      clean[dd] = Number(v);
    }
    monthRows.push([m[0], m[1], JSON.stringify(clean)]);
  }
  for (const e of events) {
    if (!Array.isArray(e) || !CODE_RE.test(e[0]) || !DATE_RE.test(e[1]) || typeof e[2] !== 'string' || e[2].length > 12 || !(Number(e[3]) > 0))
      return json({ error: 'bad event row', row: e }, 400);
  }

  const db = env.DB;
  const stmts = [
    ...multiInsert(db, 'INSERT INTO stocks (code, name, market)', 3,
      'ON CONFLICT(code) DO UPDATE SET name = excluded.name, market = excluded.market', stocks),
    ...multiInsert(db, 'INSERT INTO stock_monthly (code, ym, data)', 3,
      'ON CONFLICT(code, ym) DO UPDATE SET data = json_patch(stock_monthly.data, excluded.data)', monthRows),
    ...multiInsert(db, 'INSERT INTO stock_events (code, date, kind, factor)', 4,
      'ON CONFLICT(code, date, kind) DO UPDATE SET factor = excluded.factor', events.map(e => [e[0], e[1], e[2], Number(e[3])])),
  ];
  for (const part of chunks(stmts, 50)) await db.batch(part);
  return json({ ok: true, stocks: stocks.length, monthly: monthRows.length, events: events.length });
}
