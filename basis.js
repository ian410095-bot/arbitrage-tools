// basis.js — 黃金期現價差（GOLDft − XAUUSD）共用：換月判斷、年化價差率、兩張走勢圖
// 需先載入 pairstats.js（用它的 loadDaily）
//
// Basis.analyze(daily, live)  daily = PairStats.loadDaily(['XAU','GOLD_FUT']) 的結果，live = {fut, spot} 或 null
//   → { points:[{date, v, spot, days, ann}], rolls, next, cur, rate:{mean,std,z,n} 或 null }
// Basis.drawRecent(el, A)     最近 4 個月
// Basis.drawSeason(el, A)     最近 4 個月「之前」的一年，加上最近 4 個月疊在去年同期
//
// 券商的 GOLDft 是連續合約，1、3、5、7、11 月下旬換到下一個主力合約（10 月不換，7 月直接換到 12 月合約）。
// 換月前價差會降到接近 0，所以年化價差率 = 價差 ÷ 現貨 × 365 ÷ 距離換月天數。
(function(){
  const DAY = 864e5;
  const ROLL_MONTHS = [1, 3, 5, 7, 11];
  const ROLL_GUESS_DAY = 25;   // 還沒發生的換月，日期先估 25 日（歷史落在 20～28 日）
  const ROLL_JUMP = 8;         // 換月當天價差至少跳升這麼多（USD/oz）
  const MIN_DAYS = 10;         // 距離換月太近時年化會被雜訊放大，不計算
  const RECENT_MONTHS = 4;

  const ms = d => Date.parse(d + 'T00:00:00Z');
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const slash = d => d.replace(/-/g, '/');
  function addMonths(d, n){
    const [y, m, day] = d.split('-').map(Number);
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return iso(Date.UTC(y, m - 1 + n, Math.min(day, last)));
  }

  // 換月日 = 換月月份 18 日之後，價差單日跳升最多的那天
  function findRolls(pts){
    const best = {};
    for(let i = 1; i < pts.length; i++){
      const d = pts[i].date, jump = pts[i].v - pts[i-1].v;
      if(!ROLL_MONTHS.includes(+d.slice(5, 7)) || +d.slice(8) < 18 || jump < ROLL_JUMP) continue;
      const ym = d.slice(0, 7);
      if(!best[ym] || jump > best[ym].jump) best[ym] = { date:d, jump };
    }
    return Object.values(best).map(b => b.date).sort();
  }

  function nextRoll(last, rolls){
    let [y, m] = last.split('-').map(Number);
    for(;;){
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      if(ROLL_MONTHS.includes(m) && !rolls.some(r => r.startsWith(ym))){
        const guess = `${ym}-${ROLL_GUESS_DAY}`;
        return guess > last ? guess : iso(ms(last) + DAY);
      }
      if(++m > 12){ m = 1; y++; }
    }
  }

  function analyze(daily, live){
    const spot = daily.XAU, fut = daily.GOLD_FUT;
    const pts = [...fut.keys()].filter(d => spot.has(d)).sort().map(d => ({ date:d, v:fut.get(d) - spot.get(d), spot:spot.get(d) }));
    if(!pts.length) return null;
    const rolls = findRolls(pts);
    if(live && live.fut > 0 && live.spot > 0)
      pts[pts.length - 1] = { date:pts[pts.length - 1].date, v:live.fut - live.spot, spot:live.spot };
    const last = pts[pts.length - 1].date;
    const next = nextRoll(last, rolls);
    const all = [...rolls, next];
    let k = 0;
    for(const p of pts){
      while(all[k] <= p.date) k++;
      p.days = Math.round((ms(all[k]) - ms(p.date)) / DAY);
      p.ann = p.days >= MIN_DAYS ? p.v / p.spot * 365 / p.days * 100 : null;
    }
    // 年化價差率與過去一年比較
    const cur = pts[pts.length - 1], from = addMonths(last, -12);
    const vals = pts.filter(p => p.date > from && p.ann != null).map(p => p.ann);
    let rate = null;
    if(vals.length > 30){
      const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
      const std = Math.sqrt(vals.reduce((s, x) => s + (x - mean) ** 2, 0) / (vals.length - 1));
      rate = { mean, std, n:vals.length, z: cur.ann != null && std > 0 ? (cur.ann - mean) / std : null };
    }
    return { points:pts, rolls, next, cur, rate };
  }

  // ── 圖 ──
  const C = { recent:'#0e8f86', year:'#7d5bb8', grid:'#efece4', zero:'#cfc9ba', axis:'#b5ae9c', text:'#9a9384' };
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent, text){
    const e = document.createElementNS(NS, tag);
    for(const k in attrs) e.setAttribute(k, attrs[k]);
    if(text != null) e.textContent = text;
    parent.appendChild(e);
    return e;
  }

  function split(A){
    const last = A.cur.date, cut = addMonths(last, -RECENT_MONTHS), start = addMonths(cut, -12);
    return {
      cut, start, last,
      recent: A.points.filter(p => p.date >= cut).map(p => ({ ...p, x:ms(p.date), xs:ms(addMonths(p.date, -12)) })),
      year: A.points.filter(p => p.date >= start && p.date < cut).map(p => ({ ...p, x:ms(p.date) })),
    };
  }

  function niceTicks(lo, hi){
    const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map(k => k * mag).find(s => s >= raw);
    const out = [];
    for(let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(+v.toFixed(6));
    return out;
  }

  // lines: [{pts, xk, color, width}]；tip(t) 回傳 {html, dots:[{x, v, color}]}
  function frame(host, S, x0, x1, monthStep, lines, marks, tip, aria){
    host.innerHTML = '';
    const W = host.clientWidth || 420, H = 250, m = { t:12, r:12, b:24, l:36 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const vals = [...S.recent, ...S.year].map(p => p.v);   // 兩張圖用同一個刻度，方便對照
    const ticks = niceTicks(Math.min(0, ...vals), Math.max(...vals));
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const X = t => m.l + (t - x0) / (x1 - x0) * iw, Y = v => m.t + (1 - (v - y0) / (y1 - y0)) * ih;
    const svg = el('svg', { width:W, height:H, viewBox:`0 0 ${W} ${H}`, role:'img', 'aria-label':aria }, host);
    ticks.forEach(v => {
      el('line', { x1:m.l, x2:m.l + iw, y1:Y(v), y2:Y(v), stroke: v === 0 ? C.zero : C.grid }, svg);
      el('text', { x:m.l - 6, y:Y(v) + 4, 'text-anchor':'end', 'font-size':10, fill:C.text }, svg, v);
    });
    let [y, mo] = iso(x0).split('-').map(Number);
    for(let i = 0, n = 0; i < 16; i++){
      if(++mo > 12){ mo = 1; y++; }
      const t = Date.UTC(y, mo - 1, 1);
      if(t > x1) break;
      if(n++ % monthStep === 0 && X(t) < m.l + iw - 8) el('text', { x:X(t), y:H - 6, 'text-anchor':'middle', 'font-size':10, fill:C.text }, svg, mo + '月');
    }
    marks.forEach(t => {
      el('line', { x1:X(t), x2:X(t), y1:m.t, y2:m.t + ih, stroke:C.axis, 'stroke-dasharray':'2 3' }, svg);
      const right = X(t) > m.l + iw - 34;
      el('text', { x:X(t) + (right ? -4 : 4), y:m.t + 9, 'text-anchor':right ? 'end' : 'start', 'font-size':10, fill:C.text }, svg, '換月');
    });
    lines.forEach(L => el('path', { d:L.pts.map((p, i) => (i ? 'L' : 'M') + X(p[L.xk]).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(''),
      fill:'none', stroke:L.color, 'stroke-width':L.width, 'stroke-linejoin':'round', 'stroke-linecap':'round' }, svg));
    const R = lines[lines.length - 1], end = R.pts[R.pts.length - 1];
    if(end) el('circle', { cx:X(end[R.xk]), cy:Y(end.v), r:4, fill:R.color, stroke:'#fff', 'stroke-width':2 }, svg);

    const cross = el('line', { y1:m.t, y2:m.t + ih, stroke:C.axis, visibility:'hidden' }, svg);
    const dots = el('g', {}, svg);
    const box = document.createElement('div');
    box.className = 'chart-tip'; host.appendChild(box);
    const hit = el('rect', { x:m.l, y:m.t, width:iw, height:ih, fill:'transparent' }, svg);
    const move = ev => {
      const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - svg.getBoundingClientRect().left;
      const r = tip(x0 + (px - m.l) / iw * (x1 - x0));
      if(!r.dots.length) return;
      const cx = X(r.dots[0].x);
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
      dots.innerHTML = '';
      r.dots.forEach(d => el('circle', { cx:X(d.x), cy:Y(d.v), r:4, fill:d.color, stroke:'#fff', 'stroke-width':2 }, dots));
      box.innerHTML = r.html; box.style.display = 'block';
      box.style.left = Math.min(Math.max(cx - box.offsetWidth / 2, 0), W - box.offsetWidth) + 'px';
      box.style.top = Math.max(Math.min(...r.dots.map(d => Y(d.v))) - box.offsetHeight - 10, 0) + 'px';
    };
    const leave = () => { cross.setAttribute('visibility', 'hidden'); dots.innerHTML = ''; box.style.display = 'none'; };
    hit.addEventListener('mousemove', move); hit.addEventListener('touchmove', move, { passive:true });
    hit.addEventListener('mouseleave', leave); hit.addEventListener('touchend', leave);
  }

  const nearest = (pts, k, t) => pts.reduce((b, p) => !b || Math.abs(p[k] - t) < Math.abs(b[k] - t) ? p : b, null);

  function drawRecent(host, A){
    const S = split(A);
    frame(host, S, ms(S.cut), ms(S.last), 1, [{ pts:S.recent, xk:'x', color:C.recent, width:2 }],
      A.rolls.filter(r => r > S.cut && r <= S.last).map(ms),
      t => {
        const p = nearest(S.recent, 'x', t);
        return { dots:[{ x:p.x, v:p.v, color:C.recent }],
          html:`<b>${slash(p.date)}</b><br>價差 ${p.v.toFixed(2)}<br>距換月 ${p.days} 天` + (p.ann != null ? `<br>年化 ${p.ann.toFixed(2)}%` : '') };
      }, `最近 4 個月期現價差，目前 ${A.cur.v.toFixed(2)}`);
  }

  function drawSeason(host, A){
    const S = split(A);
    frame(host, S, ms(S.start), ms(S.cut), (host.clientWidth || 420) < 360 ? 2 : 1, [
      { pts:S.year, xk:'x', color:C.year, width:1.75 },
      { pts:S.recent, xk:'xs', color:C.recent, width:2.25 },
    ], [], t => {
      const a = nearest(S.year, 'x', t);
      if(!a) return { dots:[], html:'' };
      const b = nearest(S.recent, 'xs', a.x), hasB = b && Math.abs(b.xs - a.x) <= 4 * DAY;
      const dots = [{ x:a.x, v:a.v, color:C.year }];
      let html = `<span style="color:${C.year}">●</span> ${slash(a.date)}　${a.v.toFixed(2)}`;
      if(hasB){
        dots.push({ x:b.xs, v:b.v, color:C.recent });
        html += `<br><span style="color:${C.recent}">●</span> ${slash(b.date)}　${b.v.toFixed(2)}<br>相差 ${b.v - a.v >= 0 ? '+' : ''}${(b.v - a.v).toFixed(2)}`;
      }
      return { dots, html };
    }, '過去一年期現價差，疊上最近 4 個月的同期走勢');
  }

  window.Basis = { analyze, drawRecent, drawSeason, split, colors:C, _findRolls:findRolls };
})();
