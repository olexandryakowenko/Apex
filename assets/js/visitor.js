// First-party browser counts. No phone, email, URL, IP, user agent or referrer in the visit payload.
(() => {
  'use strict';
  const key='apex-visitor-v1', choice='apex-analytics-off';
  const privacy=document.getElementById('visit-privacy');
  const signal=navigator.globalPrivacyControl===true || navigator.doNotTrack==='1';
  let id=null, counted=false, unavailable=false;
  function optedOut() {
    try { return signal || unavailable || localStorage.getItem(choice)==='1'; }
    catch { unavailable=true; return true; }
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
    } catch { unavailable=true; return null; }
  }
  function count() {
    // Opting out clears the ID, but must never permit a second view of this document.
    if(document.prerendering || document.hidden || counted) return;
    id=current();
    if(!id) { paint(); return; }
    counted=true;
    fetch('https://apex-95tz.onrender.com/api/visit',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({visitor:id}),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',keepalive:true
    }).catch(()=>{});
  }
  window.apexVisitor=()=>optedOut()?null:id;
  function paint() {
    if(!privacy) return;
    const off=optedOut();
    privacy.hidden=false;
    privacy.disabled=signal || unavailable;
    privacy.textContent=signal?'Облік вимкнено у браузері':
      unavailable?'Облік недоступний у цьому браузері':
      off?'Увімкнути облік відвідувань':'Вимкнути облік відвідувань';
  }
  privacy?.addEventListener('click',()=>{
    try {
      if(optedOut()) {localStorage.removeItem(choice); count();}
      else {
        // Drop the identifier first, including when the preference write runs out of space.
        id=null;
        localStorage.removeItem(key);
        localStorage.setItem(choice,'1');
      }
    } catch {id=null;unavailable=true;}
    paint();
  });
  window.addEventListener('storage',e=>{
    if(e.key===key && e.newValue===null) id=null;
    if(e.key===choice){if(optedOut())id=null;paint()}
  });
  paint();
  if(document.hidden || document.prerendering) {
    document.addEventListener('visibilitychange',count);
    document.addEventListener('prerenderingchange',count,{once:true});
  } else count();
})();
