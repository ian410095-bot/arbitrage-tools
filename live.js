// live.js — 計算器頁面共用的 MT5 即時報價模組
//
// 用法：
//   const live = LiveQuotes.init({
//     after:  document.querySelector('.subtitle'),   // 狀態列插在這個元素後面
//     fields: [{ id:'xau_price', key:'XAU', digits:2 }, ...],  // key 也可以是回傳代號的函式
//     onApply: calc,                                  // 帶入報價後要重算的函式
//   });
//   live.reset('crude_price');  // 清除某欄位的「手動」標記並重新帶入（例如切換 WTI/Brent 時）
//
// 規則：自動帶入的數字顯示綠色；使用者手動改過的欄位不再覆蓋，按「恢復即時」才重新帶入。
// 沒有後端（直接開檔、或 API 尚未設定）時維持原本的手動輸入。
(function(){
  const POLL_MS = 30000;
  const STALE_SEC = 300;

  const css = `
    .live{font-size:12px;color:#aaa;margin:-14px 0 20px;display:flex;align-items:center;gap:6px;min-height:18px}
    .live .dot{width:7px;height:7px;border-radius:50%;background:#d6d1c2;flex-shrink:0}
    .live.on{color:#6b7a58}.live.on .dot{background:#7a9a4a}
    .live.stale{color:#8a6118}.live.stale .dot{background:#c99a3a}
    .live a{color:#8a7f5c;text-decoration:none;border-bottom:1px dotted #c9c3b0;cursor:pointer;margin-left:4px}
    input.live-auto{color:#4a6b28}
    @media (max-width:600px){.live{margin:-10px 0 16px}}`;

  function init(opts){
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    const bar = document.createElement('p');
    bar.className = 'live';
    bar.innerHTML = '<span class="dot"></span><span class="txt">手動輸入模式</span>';
    opts.after.insertAdjacentElement('afterend', bar);
    const txt = bar.querySelector('.txt');

    const fields = opts.fields.map(f => ({ ...f, el: document.getElementById(f.id) }));
    let quotes = null;

    fields.forEach(f => f.el.addEventListener('input', e => {
      if(!e.isTrusted) return;
      f.el.dataset.manual = '1';
      f.el.classList.remove('live-auto');
      render();
    }));

    function keyOf(f){ return typeof f.key === 'function' ? f.key() : f.key; }

    function apply(){
      if(!quotes) return;
      let changed = false;
      fields.forEach(f => {
        const q = quotes[keyOf(f)];
        if(!q || f.el.dataset.manual) return;
        const v = q.mid.toFixed(f.digits);
        if(f.el.value !== v){ f.el.value = v; changed = true; }
        f.el.classList.add('live-auto');
      });
      if(changed && opts.onApply) opts.onApply();
    }

    function render(){
      const used = fields.map(keyOf).filter(k => quotes && quotes[k]);
      if(!used.length){
        bar.className = 'live';
        txt.textContent = '手動輸入模式';
        return;
      }
      const newest = Math.max(...used.map(k => quotes[k].ts));
      const stale = Date.now()/1000 - newest > STALE_SEC;
      const t = new Date(newest*1000).toLocaleTimeString('zh-TW', {hour12:false});
      const anyManual = fields.some(f => f.el.dataset.manual);
      bar.className = 'live ' + (stale ? 'stale' : 'on');
      txt.innerHTML = (stale ? `報價未更新（最後 ${t}）` : `MT5 即時報價 · ${t}`)
        + (anyManual ? '<a class="reset">恢復即時</a>' : '');
      const a = txt.querySelector('.reset');
      if(a) a.onclick = () => { fields.forEach(f => delete f.el.dataset.manual); apply(); render(); };
    }

    async function poll(){
      try{
        const r = await fetch('/api/quotes', {cache:'no-store'});
        if(!r.ok) throw new Error(r.status);
        quotes = (await r.json()).quotes;
        apply();
      }catch(e){ /* 沒有後端 → 維持手動輸入 */ }
      render();
    }

    poll();
    setInterval(poll, POLL_MS);

    return {
      reset(id){
        const f = fields.find(x => x.id === id);
        if(!f) return;
        delete f.el.dataset.manual;
        f.el.classList.remove('live-auto');
        apply();
        render();
      },
    };
  }

  window.LiveQuotes = { init };
})();
