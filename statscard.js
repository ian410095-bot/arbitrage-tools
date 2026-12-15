// statscard.js — 「過去一年統計」卡片（金銀比、裂解價差共用；需先載入 pairstats.js）
//
// const card = StatsCard.mount(插在這個元素後面, { title, label, digits, onFill(value) });
// card.show(stats, note)   顯示統計與走勢圖（stats 來自 PairStats.seriesStats）
// card.message(text)       沒有資料時顯示訊息
// card.title(text)         改卡片標題
(function(){
  const CSS = `
  .sc-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .sc-grid .metric{background:#f8f7f3;border-radius:8px;padding:12px 14px}
  .sc-grid .mlabel{font-size:11px;color:#999;margin:0 0 4px}
  .sc-grid .mval{font-size:16px;font-weight:600;color:#1a1a1a;margin:0}
  .sc-grid .msub{font-size:11px;color:#aaa;margin-top:3px}
  .status-badge{font-size:10px;padding:2px 7px;border-radius:6px;font-weight:600;letter-spacing:.05em;margin-left:6px;vertical-align:2px}
  .status-badge.normal{background:#eef3e6;color:#4a6b28}
  .status-badge.deviated{background:#faf1dc;color:#8a6118}
  .status-badge.extreme{background:#f7dfd9;color:#8a2818}
  .sc-note{font-size:12px;color:#999;margin-top:10px;line-height:1.6}
  .sc-note.warn{color:#8a6118}
  .sc-fill{font-size:12px;color:#aaa;margin-top:6px}
  .sc-fill a{color:#8a7f5c;text-decoration:none;border-bottom:1px dotted #c9c3b0;cursor:pointer;margin-left:6px}
  .chart{position:relative;margin-top:14px}
  .chart-empty{font-size:13px;color:#aaa;text-align:center;padding:30px 0}
  .chart-tip{position:absolute;display:none;pointer-events:none;background:#fff;border:1px solid #e0ddd4;border-radius:7px;padding:6px 9px;font-size:12px;color:#555;line-height:1.5;box-shadow:0 2px 8px rgba(0,0,0,.06);white-space:nowrap}
  .chart-tip b{color:#1a1a1a;font-weight:600}
  @media (max-width:600px){ .sc-grid{grid-template-columns:1fr 1fr} }`;

  function mount(after, opt){
    if(!document.getElementById('statscard-css')){
      const st = document.createElement('style');
      st.id = 'statscard-css'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    const dg = opt.digits;
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <p class="section-title"></p>
      <div class="sc-grid">
        <div class="metric"><p class="mlabel">目前${opt.label}</p><p class="mval" data-k="current">—</p></div>
        <div class="metric"><p class="mlabel">一年平均值</p><p class="mval" data-k="mean">—</p></div>
        <div class="metric"><p class="mlabel">一年中位數</p><p class="mval" data-k="median">—</p></div>
        <div class="metric"><p class="mlabel">Z 值<span class="status-badge" data-k="badge" style="display:none"></span></p><p class="mval" data-k="z">—</p><p class="msub">（目前 − 平均）÷ 標準差</p></div>
        <div class="metric"><p class="mlabel">百分位</p><p class="mval" data-k="pct">—</p><p class="msub">一年中 ≤ 目前的天數比例</p></div>
        <div class="metric"><p class="mlabel">標準差</p><p class="mval" data-k="std">—</p><p class="msub" data-k="range"></p></div>
      </div>
      <p class="sc-note" data-k="note">載入中…</p>
      <p class="sc-fill" data-k="fill" style="display:none">目標${opt.label}帶入<a data-k="fill_mean">一年平均</a><a data-k="fill_median">一年中位數</a></p>
      <div class="chart" data-k="chart"></div>`;
    card.querySelector('.section-title').textContent = opt.title;
    after.parentNode.insertBefore(card, after.nextSibling);
    const q = k => card.querySelector(`[data-k="${k}"]`);
    let last = null;

    q('fill_mean').onclick = () => last && opt.onFill && opt.onFill(+last.mean.toFixed(dg));
    q('fill_median').onclick = () => last && opt.onFill && opt.onFill(+last.median.toFixed(dg));

    function clear(){
      ['current','mean','median','z','pct','std'].forEach(k => q(k).textContent = '—');
      q('range').textContent = ''; q('badge').style.display = 'none'; q('fill').style.display = 'none';
      q('chart').innerHTML = '';
    }
    function message(text){ last = null; clear(); q('note').className = 'sc-note'; q('note').textContent = text; }

    let drawn = '';
    function show(s, note){
      if(!s){ message('還沒有歷史資料'); return; }
      last = s;
      const f = v => v.toFixed(dg);
      q('current').textContent = f(s.current);
      q('mean').textContent = f(s.mean);
      q('median').textContent = f(s.median);
      q('z').textContent = (s.z >= 0 ? '+' : '') + s.z.toFixed(2);
      q('pct').textContent = s.pct.toFixed(0) + '%';
      q('std').textContent = f(s.std);
      q('range').textContent = `區間 ${f(s.min)} – ${f(s.max)}`;
      const st = PairStats.zStatus(s.z);
      const b = q('badge'); b.textContent = st.text; b.className = 'status-badge ' + st.cls; b.style.display = '';
      q('note').className = 'sc-note' + (s.full ? '' : ' warn');
      q('note').textContent = (s.full ? '' : `資料累積中（目前 ${s.days} 天）。`)
        + `樣本 ${s.days} 個交易日：${s.from.replace(/-/g, '/')} – ${s.to.replace(/-/g, '/')}。` + (note || '');
      q('fill').style.display = opt.onFill ? '' : 'none';
      // 只有內容變了才重畫（輸入框每打一個字都會呼叫）
      const sig = s.days + '|' + s.to + '|' + s.current;
      if(sig !== drawn){ drawn = sig; PairStats.drawChart(q('chart'), s, { label: opt.label, digits: dg }); }
    }

    let t;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if(last){ drawn = ''; show(last, q('note').dataset.extra); } }, 150); });
    return {
      show: (s, note) => { q('note').dataset.extra = note || ''; show(s, note); },
      message,
      title: t => { card.querySelector('.section-title').textContent = t; },
    };
  }

  window.StatsCard = { mount };
})();
