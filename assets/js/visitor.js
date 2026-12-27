// First-party browser counts. No phone, email, URL, IP, user agent or referrer in the visit payload.
(() => {
  'use strict';
  const key='apex-visitor-v1', choice='apex-analytics-off';
  const privacy=document.getElementById('visit-privacy');
  const signal=navigator.globalPrivacyControl===true || navigator.doNotTrack==='1';
  let id=null;
  function optedOut() {
    try { return signal || localStorage.getItem(choice)==='1'; } catch { return true; }
  }
  function current() {
    if(optedOut()) return null;
    try {
      const now=Date.now();
      let saved;
      try { saved=JSON.parse(localStorage.getItem(key)); } catch {}
      if (typeof saved?.id==='string' && /^[a-f0-9]{32}$/.test(saved.id) && now<saved.until) return saved.id;
      const value=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
      localStorage.setItem(key,JSON.stringify({id:value,until:now+90*86400000}));
      return value;
    } catch { return null; }
  }
  function count() {
    if(document.prerendering || document.hidden || id) return;
    id=current();
    if(!id) return;
    fetch('https://apex-95tz.onrender.com/api/visit',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({visitor:id}),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',keepalive:true
    }).catch(()=>{});
  }
  window.apexVisitor=()=>optedOut()?null:id;
  const paint=()=>{
    if(!privacy) return;
    privacy.hidden=false;
    privacy.disabled=signal;
    privacy.textContent=signal?'Облік вимкнено у браузері':optedOut()?'Увімкнути облік відвідувань':'Вимкнути облік відвідувань';
  };
  privacy?.addEventListener('click',()=>{
    try {
      if(optedOut()) {localStorage.removeItem(choice); count();}
      else {localStorage.setItem(choice,'1');localStorage.removeItem(key);id=null;}
      paint();
    } catch {privacy.textContent='Облік недоступний у цьому браузері';privacy.disabled=true}
  });
  window.addEventListener('storage',e=>{if(e.key===choice){if(optedOut())id=null;paint()}});
  paint();
  if(document.hidden || document.prerendering) {
    document.addEventListener('visibilitychange',count);
    document.addEventListener('prerenderingchange',count,{once:true});
  } else count();
})();
