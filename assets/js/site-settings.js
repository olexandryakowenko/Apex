// Only the public projection is ever cached. The admin page does not load this script.
(() => {
  'use strict';
  const endpoint='https://apex-95tz.onrender.com/api/site-settings';
  const cacheKey='apex-public-settings-v1';
  const rateKeys=['mechanic','electric','engine'];
  const base=['#ff8045','#0b0e11','#151b20','#f5f6f8'];
  const format=n=>String(n).replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0');
  const root=document.documentElement;
  let lastRead=0, inFlight=false, applied, lastSeason;
  const messages=[];
  for (const section of document.querySelectorAll('.estimator, .listing')) {
    const line=document.createElement('p');
    line.className='rate-status';
    line.role='status';
    line.hidden=true;
    section.prepend(line);
    messages.push(line);
  }
  function status(message='') {
    for(const m of messages) {
      m.textContent=message;
      m.hidden=!message;
    }
  }
  function prices(rates) {
    document.querySelectorAll('[data-estimate]').forEach(box=>{
      for (const input of box.querySelectorAll('input[data-rate]')) {
        const rate=rates[input.value];
        input.dataset.rate=String(rate);
        input.nextElementSibling.querySelector('b').textContent=
          (input.hasAttribute('data-from')?'від ':'')+format(rate)+' грн/год';
      }
      // Keep the visitor's chosen service and time, including manual paint estimates.
      box.querySelector('input[type=range]').dispatchEvent(new Event('input'));
    });
    // Each priced variant carries its rate key and minutes, or an explicit fixed amount.
    for (const job of document.querySelectorAll('[data-labor]')) {
      const costs=job.dataset.labor.split(' ').map(term=>{
        const [type,n]=term.split(':');
        return type==='fixed' ? Number(n) : Math.max(1,Math.round(rates[type]*Number(n)/60));
      });
      if (!costs.every(Number.isFinite)) continue;
      const lo=Math.min(...costs), hi=Math.max(...costs);
      const span=job.querySelector('.estimate');
      span.lastChild.data=(lo===hi?'≈ '+format(lo):format(lo)+'–'+format(hi))+' грн';
      span.classList.toggle('single-price',lo===hi);
      job.classList.toggle('long-price',span.lastChild.data.length>15);
      job.querySelectorAll('.examples dd').forEach((dd,i)=>{
        dd.textContent=dd.textContent.split(' · ')[0]+' · ≈ '+format(costs[i])+' грн';
      });
    }
  }
  function light(hex) {
    const v=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255)
      .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    return .2126*v[0]+.7152*v[1]+.0722*v[2]>.179;
  }
  function appearance(theme) {
    const palette=[theme.accent,theme.background,theme.surface,theme.text];
    const custom=palette.some((s,i)=>s.toLowerCase()!==base[i]);
    root.classList.toggle('custom-palette',custom);
    root.classList.toggle('pale-theme',custom && light(theme.background));
    const names=['--hot','--bg','--panel','--fg','--button-ink'];
    const values=[...palette,light(theme.accent)?'#050505':'#fff'];
    names.forEach((k,i)=>custom?root.style.setProperty(k,values[i]):root.style.removeProperty(k));
    document.querySelector('meta[name="theme-color"]').content=theme.background;
    if (theme.season!==lastSeason) {
      window.ApexSeason?.mount(document.body,theme.season);
      lastSeason=theme.season;
    }
  }
  function apply(snapshot) {
    const s=snapshot?.settings, t=s?.theme;
    if (!Number.isInteger(snapshot?.revision) || !t ||
        ![t.accent,t.background,t.surface,t.text].every(x=>typeof x==='string' && /^#[0-9a-f]{6}$/i.test(x)) ||
        !['none','snow','halloween','summer'].includes(t.season) ||
        !rateKeys.every(k=>Number.isInteger(s.rates?.[k]) && s.rates[k]>=1 && s.rates[k]<=99999)) return false;
    const next=JSON.stringify(s);
    if (next!==applied) {
      prices(s.rates);
      window.applyApexContacts?.(s);
      appearance(t);
      applied=next;
    }
    return true;
  }
  async function refresh() {
    if (inFlight) return;
    inFlight=true;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),45000);
    const slow=setTimeout(()=>status('Оновлюємо ставки. Наведені ціни можуть змінитися.'),1200);
    try {
      const response=await fetch(endpoint,{credentials:'omit',redirect:'error',cache:'no-store',
        referrerPolicy:'no-referrer',signal:controller.signal});
      if (!response.ok) throw new Error();
      const data=await response.json();
      if (!apply(data)) throw new Error();
      try {localStorage.setItem(cacheKey,JSON.stringify({data,time:Date.now()}))} catch {}
      lastRead=Date.now();
      status();
    } catch {
      status('Не вдалося оновити ставки. Уточніть вартість перед записом.');
    } finally {clearTimeout(slow);clearTimeout(timeout);inFlight=false}
  }
  try {
    const cached=JSON.parse(localStorage.getItem(cacheKey));
    if (cached && Date.now()-cached.time<86400000) apply(cached.data);
  } catch { /* Private mode or empty cache. */ }
  refresh();
  window.addEventListener('pageshow',e=>{if(e.persisted) refresh()});
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && Date.now()-lastRead>15000) refresh();
  });
})();
