// GET /api/stocks — 台股上市櫃（含 ETF）代碼與名稱清單，給輸入代碼時自動帶名稱用
// 回傳 { stocks: [[code, name, market], ...] }，market: 'TWSE' 上市 / 'TPEx' 上櫃
// 結果在 Cloudflare 邊緣快取 1 小時，避免每次開頁都讀 2,000 多筆資料

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.DB) return new Response('{"error":"DB not configured"}', { status: 503 });
  const cache = caches.default;
  const key = new Request(new URL(request.url).origin + '/api/stocks');
  const hit = await cache.match(key);
  if (hit) return hit;

  const { results } = await env.DB.prepare('SELECT code, name, market FROM stocks ORDER BY code').all();
  const res = new Response(JSON.stringify({ stocks: results.map(r => [r.code, r.name, r.market]) }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
  waitUntil(cache.put(key, res.clone()));
  return res;
}
