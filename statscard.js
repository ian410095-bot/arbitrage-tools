// statscard.js — 「過去 N 年統計」卡片（金銀比、裂解價差、股票配對共用；需先載入 pairstats.js）
//
// const card = StatsCard.mount(插在這個元素後面, { subject, label, digits, onFill(value), onStats(stats, 期間名稱) });
// card.show(points, live, note)  points = [{date, ratio}]（每日），live = 目前值；依選的 1／2／3 年計算並畫圖
// card.message(text)             沒有資料時顯示訊息
// card.subject(text)             改標題中的主題（「過去 N 年 ___ 統計」）
// 選的年數存在 localStorage（statsYears），各頁共用
(function(){
  const YEARS = [1, 2, 3];
  const CN = { 1:'一', 2:'兩', 3:'三' };
  const CSS = `
  .sc-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}
  .sc-head .section-title{margin:0}
  .sc-years{display:flex;border:1px solid #ddd;border-radius:7px;overflow:hidden;flex-shrink:0}
  .sc-years button{padding:4px 12px;font-size:12px;border:none;background:transparent;color:#888;cursor:pointer;font-family:inherit}
  .sc-years button+button{border-left:1px solid #ddd}
  .sc-years button.on{background:#f0ede4;color:#4f5d3a;font-weight:600}
  .sc-years button:not(.on):hover{background:#f5f4f0}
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
    let years = PairStats.savedYears(), subject = opt.subject;
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="sc-head">
        <p class="section-title" data-k="title"></p>
        <div class="sc-years" role="group" aria-label="統計期間">
          ${YEARS.map(y => `<button type="button" data-y="${y}">${y} 年</button>`).join('')}
        </div>
      </div>
      <div class="sc-grid">
        <div class="metric"><p class="mlabel">目前${opt.label}</p><p class="mval" data-k="current">—</p></div>
        <div class="metric"><p class="mlabel"><span data-k="yl"></span>平均值</p><p class="mval" data-k="mean">—</p></div>
        <div class="metric"><p class="mlabel"><span data-k="yl"></span>中位數</p><p class="mval" data-k="median">—</p></div>
        <div class="metric"><p class="mlabel">Z 值<span class="status-badge" data-k="badge" style="display:none"></span></p><p class="mval" data-k="z">—</p><p class="msub">（目前 − 平均）÷ 標準差</p></div>
        <div class="metric"><p class="mlabel">百分位</p><p class="mval" data-k="pct">—</p><p class="msub">期間內 ≤ 目前的天數比例</p></div>
        <div class="metric"><p class="mlabel">標準差</p><p class="mval" data-k="std">—</p><p class="msub" data-k="range"></p></div>
      </div>
      <p class="sc-note" data-k="note">載入中…</p>
      <p class="sc-fill" data-k="fill" style="display:none">目標${opt.label}帶入<a data-k="fill_mean"></a><a data-k="fill_median"></a></p>
      <div class="chart" data-k="chart"></div>`;
    after.parentNode.insertBefore(card, after.nextSibling);
    const q = k => card.querySelector(`[data-k="${k}"]`);
    const qa = k => card.querySelectorAll(`[data-k="${k}"]`);

    let input = null;   // { points, live, note }
    let last = null;    // 目前顯示的統計
    let drawn = '';

    function labels(){
      q('title').textContent = `過去${CN[years]}年${subject}統計`;
      qa('yl').forEach(e => e.textContent = CN[years] + '年');
      q('fill_mean').textContent = CN[years] + '年平均';
      q('fill_median').textContent = CN[years] + '年中位數';
      card.querySelectorAll('[data-y]').forEach(b => {
        const on = +b.dataset.y === years;
        b.className = on ? 'on' : '';
        b.setAttribute('aria-pressed', on);
      });
    }
    labels();

    card.querySelectorAll('[data-y]').forEach(b => b.onclick = () => {
      years = +b.dataset.y;
      try{ localStorage.setItem('statsYears', years); }catch(e){}
      labels(); render();
    });
    q('fill_mean').onclick = () => last && opt.onFill && opt.onFill(+last.mean.toFixed(dg));
    q('fill_median').onclick = () => last && opt.onFill && opt.onFill(+last.median.toFixed(dg));

    function clear(){
      ['current','mean','median','z','pct','std'].forEach(k => q(k).textContent = '—');
      q('range').textContent = ''; q('badge').style.display = 'none'; q('fill').style.display = 'none';
      q('chart').innerHTML = ''; drawn = '';
    }
    function message(text){ input = null; last = null; clear(); if(opt.onStats) opt.onStats(null); q('note').className = 'sc-note'; q('note').textContent = text; }

    function render(force){
      if(!input) return;
      const s = PairStats.seriesStats(input.points, input.live, years);
      if(!s){ message('還沒有歷史資料'); return; }
      last = s;
      if(opt.onStats) opt.onStats(s, CN[years] + '年');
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
      q('note').textContent = (s.full ? '' : `資料不足${CN[years]}年（目前只有 ${s.days} 天）。`)
        + `樣本 ${s.days} 個交易日：${s.from.replace(/-/g, '/')} – ${s.to.replace(/-/g, '/')}。` + (input.note || '');
      q('fill').style.display = opt.onFill ? '' : 'none';
      // 只有內容變了才重畫（輸入框每打一個字都會呼叫）
      const sig = s.days + '|' + s.from + '|' + s.to + '|' + s.current;
      if(force || sig !== drawn){ drawn = sig; PairStats.drawChart(q('chart'), s, { label: opt.label, digits: dg }); }
    }

    let t;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => render(true), 150); });
    return {
      show: (points, live, note) => { input = { points, live, note }; render(); },
      message,
      subject: text => { subject = text; labels(); },
    };
  }

  window.StatsCard = { mount };
})();
