// pairstats.js — 股票配對共用：代碼清單、歷史收盤、除權息調整、1～3 年統計、走勢圖
//
// PairStats.loadStocks()            → Map(code → {name, market})
// PairStats.loadPair(a, b)          → { a:{code,name,market,close,date}, b:{...}, points:[{date, ratio}] } 或丟出錯誤
// PairStats.zStatus(z)              → { cls:'normal'|'deviated'|'extreme', text }
// PairStats.drawChart(el, stats, {label, digits}) → 在 el 裡畫走勢（平均線、±1σ / ±2σ 區帶、滑鼠十字線）
// PairStats.loadDaily(keys) / combine(daily, keys, fn) / seriesStats(points, live, years)
//                                   → 每日序列的 1～3 年統計
// PairStats.savedYears()            → 使用者選的統計期間（1、2、3 年，各頁共用）
// PairStats.savedPair() / savePair(a, b) → 首頁與配對頁共用目前選的配對
(function(){
  const WINDOW_DAYS = 365;
  const FULL_YEAR_DAYS = 200;   // 少於這個樣本數就標示「資料累積中」
  const JUMP = 1.5;             // 沒有事件紀錄卻單日跳動超過 ±50%（遠超漲跌幅 10%）且之前停牌過 → 視為分割、面額變更等公司行動
  const HALT_DAYS = 5;          // 與前一個成交日相隔幾個日曆天以上算停牌（一般週末為 3）

  let stocksPromise = null;
  function loadStocks(){
    if(!stocksPromise){
      stocksPromise = fetch('/api/stocks').then(r => {
        if(!r.ok) throw new Error('stocks ' + r.status);
        return r.json();
      }).then(j => new Map(j.stocks.map(([c, n, m]) => [c, { name:n, market:m }])))
        .catch(e => { stocksPromise = null; throw e; });
    }
    return stocksPromise;
  }

  // 未調整收盤 + 事件 → 由新到舊累乘調整係數，得到「以最新價格為基準」的調整後收盤
  function adjusted(stock){
    const pts = [];
    for(const [ym, days] of Object.entries(stock.months))
      for(const [dd, close] of Object.entries(days)) pts.push([ym + '-' + dd, close]);
    pts.sort((x, y) => x[0] < y[0] ? -1 : 1);
    const events = stock.events || [];
    const out = new Array(pts.length);
    let F = 1;
    for(let i = pts.length - 1; i >= 0; i--){
      out[i] = { date: pts[i][0], raw: pts[i][1], adj: pts[i][1] * F };
      if(i === 0) break;
      // 這一天（含前一個交易日之後到這天之間）的事件，影響更早的價格
      const prevDate = pts[i-1][0], date = pts[i][0];
      let f = 1, found = false;
      for(const [d, factor] of events) if(d > prevDate && d <= date){ f *= factor; found = true; }
      if(!found){
        const jump = pts[i][1] / pts[i-1][1];
        const gap = (new Date(date) - new Date(prevDate)) / 864e5;   // 分割換發前會停牌約一週；沒停牌的大漲跌是真實行情
        if(gap >= HALT_DAYS && (jump > JUMP || jump < 1 / JUMP)) f = jump;
      }
      F *= f;
    }
    return out;
  }

  // 兩檔調整後收盤 → 共同交易日的比值 [{date, ratio}]
  function ratios(adjA, adjB){
    const mapB = new Map(adjB.map(p => [p.date, p]));
    return adjA.filter(p => mapB.has(p.date)).map(p => ({ date:p.date, ratio: p.adj / mapB.get(p.date).adj }));
  }

  // 通用：[{date, ratio}]（依日期排序）→ 近 years 年統計（預設 1 年）。live 有值時取代最後一天（用即時報價當「目前」）
  function seriesStats(joined, live, years){
    years = years || 1;
    if(!joined.length) return null;
    if(live != null && isFinite(live)) joined = [...joined.slice(0, -1), { date: joined[joined.length - 1].date, ratio: live }];
    const last = joined[joined.length - 1].date;
    const start = new Date(new Date(last + 'T00:00:00Z').getTime() - WINDOW_DAYS * years * 864e5).toISOString().slice(0, 10);
    const series = joined.filter(p => p.date > start);
    const vals = series.map(p => p.ratio);
    const n = vals.length;
    const mean = vals.reduce((s, v) => s + v, 0) / n;
    const std = n > 1 ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0;
    const sorted = [...vals].sort((x, y) => x - y);
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n/2 - 1] + sorted[n/2]) / 2;
    const current = vals[n - 1];
    return {
      days: n, full: n >= FULL_YEAR_DAYS * years, years,
      from: series[0].date, to: last,
      mean, median, std, current,
      z: std > 0 ? (current - mean) / std : 0,
      pct: sorted.filter(v => v <= current).length / n * 100,
      min: sorted[0], max: sorted[n - 1],
      series,
    };
  }

  async function loadPair(a, b){
    const r = await fetch('/api/stocks/history?codes=' + encodeURIComponent(a + ',' + b));
    if(!r.ok) throw new Error('history ' + r.status);
    const j = (await r.json()).codes;
    const leg = code => {
      const s = j[code];
      if(!s) return null;
      const adj = adjusted(s);
      const last = adj[adj.length - 1];
      return { code, name:s.name, market:s.market, close: last ? last.raw : null, date: last ? last.date : null, adj };
    };
    const A = leg(a), B = leg(b);
    return { a:A, b:B, points: A && B ? ratios(A.adj, B.adj) : [] };
  }

  // 商品每日收盤：loadDaily(['XAU','XAG']) → { XAU: Map(date → close), ... }
  const dailyCache = {};
  function loadDaily(keys){
    const id = keys.join(',');
    if(!dailyCache[id]){
      dailyCache[id] = fetch('/api/daily?keys=' + encodeURIComponent(id)).then(r => {
        if(!r.ok) throw new Error('daily ' + r.status);
        return r.json();
      }).then(j => {
        const out = {};
        for(const k of keys) out[k] = new Map(j.keys[k] || []);
        return out;
      }).catch(e => { delete dailyCache[id]; throw e; });
    }
    return dailyCache[id];
  }

  // 多個商品依共同交易日組合：combine(daily, ['XAU','XAG'], (xau, xag) => xau / xag) → [{date, ratio}]
  function combine(daily, keys, fn){
    const maps = keys.map(k => daily[k]);
    const dates = [...maps[0].keys()].filter(d => maps.every(m => m.has(d))).sort();
    return dates.map(d => ({ date:d, ratio: fn(...maps.map(m => m.get(d))) })).filter(p => isFinite(p.ratio));
  }

  function zStatus(z){
    const az = Math.abs(z);
    if(az >= 2) return { cls:'extreme', text:'極端' };
    if(az >= 1) return { cls:'deviated', text:'偏離' };
    return { cls:'normal', text:'正常' };
  }

  function savedYears(){
    let y = 1;
    try{ y = +localStorage.getItem('statsYears'); }catch(e){}
    return [1, 2, 3].includes(y) ? y : 1;
  }

  function savedPair(){
    try{ const p = JSON.parse(localStorage.getItem('stockPair')); if(p && p.a && p.b) return p; }catch(e){}
    return { a:'2327', b:'2492' };
  }
  function savePair(a, b){ try{ localStorage.setItem('stockPair', JSON.stringify({ a, b })); }catch(e){} }

  // ── 走勢圖（SVG）──
  const C = {
    line:'#4f5d3a', mean:'#8a7f5c', band1:'rgba(138,127,92,.14)', band2:'rgba(138,127,92,.07)',
    grid:'#efece4', axis:'#b5ae9c', text:'#9a9384', textStrong:'#555',
  };
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent){
    const e = document.createElementNS(NS, tag);
    for(const k in attrs) e.setAttribute(k, attrs[k]);
    if(parent) parent.appendChild(e);
    return e;
  }

  function drawChart(host, s, opts){
    const lbl = (opts && opts.label) || '比值', dg = (opts && opts.digits != null) ? opts.digits : 3;
    host.innerHTML = '';
    if(!s || s.days < 2){ host.innerHTML = '<p class="chart-empty">資料不足，無法畫走勢圖</p>'; return; }
    const W = host.clientWidth || 600, H = 240;
    const m = { t:12, r:58, b:24, l:44 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const svg = el('svg', { width:W, height:H, viewBox:`0 0 ${W} ${H}`, role:'img',
      'aria-label':`走勢，${s.from} 至 ${s.to}，平均 ${s.mean.toFixed(dg)}，目前 ${s.current.toFixed(dg)}` }, host);

    const lo = Math.min(s.min, s.mean - 2 * s.std), hi = Math.max(s.max, s.mean + 2 * s.std);
    const pad = (hi - lo) * 0.05 || 0.01;
    const y0 = lo - pad, y1 = hi + pad;
    const n = s.series.length;
    const x = i => m.l + (n === 1 ? iw / 2 : i / (n - 1) * iw);
    const y = v => m.t + (1 - (v - y0) / (y1 - y0)) * ih;

    // 區帶 ±2σ、±1σ
    const band = (k, fill) => el('rect', { x:m.l, width:iw, y:y(s.mean + k * s.std), height:Math.max(0, y(s.mean - k * s.std) - y(s.mean + k * s.std)), fill }, svg);
    band(2, C.band2); band(1, C.band1);

    // 格線與 y 軸刻度
    const ticks = 4;
    for(let i = 0; i <= ticks; i++){
      const v = y0 + (y1 - y0) * i / ticks;
      el('line', { x1:m.l, x2:m.l + iw, y1:y(v), y2:y(v), stroke:C.grid, 'stroke-width':1 }, svg);
      el('text', { x:m.l - 6, y:y(v) + 4, 'text-anchor':'end', 'font-size':10, fill:C.text }, svg).textContent = v.toFixed(dg);
    }
    // x 軸：一年內每季、超過一年每半年一個月份標籤（窄螢幕再放寬）
    const span = (new Date(s.to) - new Date(s.from)) / 864e5 / 365;
    const every = span > 1.2 ? (W < 500 ? 12 : 6) : 3;
    let lastMonth = '';
    s.series.forEach((p, i) => {
      const mo = p.date.slice(0, 7);
      if(mo !== lastMonth && (+p.date.slice(5, 7) - 1) % every === 0){
        el('text', { x:x(i), y:H - 6, 'text-anchor':'middle', 'font-size':10, fill:C.text }, svg).textContent = p.date.slice(2, 7).replace('-', '/');
      }
      lastMonth = mo;
    });

    // 平均線
    el('line', { x1:m.l, x2:m.l + iw, y1:y(s.mean), y2:y(s.mean), stroke:C.mean, 'stroke-width':1.5, 'stroke-dasharray':'4 3' }, svg);
    // 右側直接標註
    const label = (v, t, strong) => el('text', { x:m.l + iw + 6, y:y(v) + 4, 'font-size':10, fill: strong ? C.textStrong : C.text }, svg).textContent = t;
    label(s.mean, '平均', true);
    label(s.mean + s.std, '+1σ'); label(s.mean - s.std, '−1σ');
    label(s.mean + 2 * s.std, '+2σ'); label(s.mean - 2 * s.std, '−2σ');

    // 比值線
    el('path', { d: s.series.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(p.ratio).toFixed(1)).join(''),
      fill:'none', stroke:C.line, 'stroke-width':2, 'stroke-linejoin':'round', 'stroke-linecap':'round' }, svg);
    // 最新點
    el('circle', { cx:x(n - 1), cy:y(s.current), r:4, fill:C.line, stroke:'#fff', 'stroke-width':2 }, svg);

    // 滑鼠十字線 + 提示
    const cross = el('line', { y1:m.t, y2:m.t + ih, stroke:C.axis, 'stroke-width':1, visibility:'hidden' }, svg);
    const dot = el('circle', { r:4, fill:C.line, stroke:'#fff', 'stroke-width':2, visibility:'hidden' }, svg);
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    host.appendChild(tip);
    const hit = el('rect', { x:m.l, y:m.t, width:iw, height:ih, fill:'transparent' }, svg);
    const move = ev => {
      const rect = svg.getBoundingClientRect();
      const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      const i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / iw * (n - 1))));
      const p = s.series[i], cx = x(i), cy = y(p.ratio);
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('visibility', 'visible');
      const z = s.std > 0 ? (p.ratio - s.mean) / s.std : 0;
      tip.innerHTML = `<b>${p.date.replace(/-/g, '/')}</b><br>${lbl} ${p.ratio.toFixed(dg)}<br>Z ${z >= 0 ? '+' : ''}${z.toFixed(2)}`;
      tip.style.display = 'block';
      const tw = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(cx - tw / 2, 0), W - tw) + 'px';
      tip.style.top = Math.max(cy - tip.offsetHeight - 10, 0) + 'px';
    };
    const leave = () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; };
    hit.addEventListener('mousemove', move);
    hit.addEventListener('touchmove', move, { passive:true });
    hit.addEventListener('mouseleave', leave);
    hit.addEventListener('touchend', leave);
  }

  window.PairStats = { loadStocks, loadPair, loadDaily, combine, seriesStats, zStatus, drawChart, savedYears, savedPair, savePair, _adjusted:adjusted };
})();
