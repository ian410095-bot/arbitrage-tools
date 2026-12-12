// GET /api/stocks/history?codes=2327,2492
// 回傳每檔近 13 個月的「未調整」收盤價與除權息/減資等事件，調整與統計在瀏覽器端 pairstats.js 計算
// { codes: { "2327": { name, market, months: { "2026-12": { "11": 339.5, ... } }, events: [["2026-07-15", 0.97], ...] } } }

const CODE_RE = /^[0-9A-Z]{4,6}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'DB not configured' }, 503);
  const url = new URL(request.url);
  const codes = [...new Set((url.searchParams.get('codes') || '').toUpperCase().split(',').map(s => s.trim()))]
    .filter(c => CODE_RE.test(c)).slice(0, 4);
  if (!codes.length) return json({ error: 'codes required' }, 400);

  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth() - 1, 1));
  const fromYm = from.toISOString().slice(0, 7);
  const fromDate = fromYm + '-01';

  const out = {};
  for (const code of codes) {
    const [info, months, events] = await env.DB.batch([
      env.DB.prepare('SELECT name, market FROM stocks WHERE code = ?1').bind(code),
      env.DB.prepare('SELECT ym, data FROM stock_monthly WHERE code = ?1 AND ym >= ?2').bind(code, fromYm),
      env.DB.prepare('SELECT date, factor FROM stock_events WHERE code = ?1 AND date >= ?2 ORDER BY date').bind(code, fromDate),
    ]);
    const meta = info.results[0];
    if (!meta) { out[code] = null; continue; }
    const m = {};
    for (const r of months.results) m[r.ym] = JSON.parse(r.data);
    out[code] = { name: meta.name, market: meta.market, months: m, events: events.results.map(r => [r.date, r.factor]) };
  }
  return json({ codes: out });
}
