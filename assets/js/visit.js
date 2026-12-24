document.querySelectorAll('[data-map]').forEach(box=>{
  const frame=box.querySelector('iframe');
  const toggle=box.querySelector('button');
  const label=toggle.querySelector('span');
  const setActive=on=>{
    box.classList.toggle('interactive',on);
    toggle.setAttribute('aria-pressed',String(on));
    label.textContent=on?'Вимкнути керування':'Активувати карту';
    frame.inert=!on;
    frame.tabIndex=on?0:-1;
  };
  toggle.addEventListener('click',()=>setActive(!box.classList.contains('interactive')));
  box.addEventListener('keydown',e=>{
    if(e.key==='Escape'){ setActive(false);toggle.focus({preventScroll:true}) }
  });
  toggle.hidden=false;
  setActive(false);
});
document.querySelectorAll('[data-copy]').forEach(btn=>{
  if(!navigator.clipboard) return;
  btn.hidden=false;
  let timer;
  btn.addEventListener('click',async()=>{
    const text=btn.querySelector('span');
    try {
      await navigator.clipboard.writeText(btn.dataset.copy);
      text.textContent='Адресу скопійовано';
    } catch {
      const r=document.createRange();
      r.selectNodeContents(document.querySelector('[data-address]'));
      const s=window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      text.textContent='Скопіюйте виділену адресу';
    }
    clearTimeout(timer);
    timer=setTimeout(()=>text.textContent='Скопіювати адресу',3800);
  });
});

document.querySelectorAll('[data-gallery]').forEach(gallery=>{
  const dialog=gallery.querySelector('dialog');
  if(typeof dialog?.showModal!=='function') return;
  const links=Array.from(gallery.querySelectorAll('[data-picture]'));
  const image=dialog.querySelector('img');
  const counter=dialog.querySelector('[data-counter]');
  const title=dialog.querySelector('[data-title]');
  const caption=dialog.querySelector('[data-caption]');
  const n=links.length;
  let current=0, trigger=null, touch=null;
  const show=idx=>{
    current=(idx+n)%n;
    const a=links[current];
    image.alt=a.dataset.alt;
    image.src=a.href;
    title.textContent=a.dataset.picture;
    caption.textContent=a.dataset.caption;
    counter.textContent=String(current+1).padStart(2,'0')+' / '+String(n).padStart(2,'0');
  };
  const open=(idx,target)=>{
    trigger=target;
    show(idx);
    dialog.showModal();
    document.documentElement.classList.add('photo-open');
  };
  links.forEach((a,i)=>a.addEventListener('click',event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    open(i,a);
  }));
  dialog.querySelector('[data-close]').addEventListener('click',()=>dialog.close());
  dialog.querySelector('[data-next]').addEventListener('click',()=>show(current+1));
  dialog.querySelector('[data-prev]').addEventListener('click',()=>show(current-1));
  dialog.addEventListener('keydown',e=>{
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      e.preventDefault();show(current+(e.key==='ArrowRight'?1:-1));
    }
  });
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
  image.addEventListener('touchstart',e=>{
    touch=e.touches.length===1?e.touches[0]:null;
  },{passive:true});
  image.addEventListener('touchcancel',()=>touch=null);
  image.addEventListener('touchend',e=>{
    if(!touch || e.touches.length)return;
    const dx=e.changedTouches[0].clientX-touch.clientX;
    const dy=e.changedTouches[0].clientY-touch.clientY;
    touch=null;
    if(Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.4)show(current+(dx<0?1:-1));
  },{passive:true});
  dialog.addEventListener('close',()=>{
    document.documentElement.classList.remove('photo-open');
    trigger?.focus({preventScroll:true});
  });
  const all=gallery.querySelector('[data-all]');
  all.hidden=false;
  all.addEventListener('click',()=>open(0,all));
  gallery.classList.add('ready');
});

// Rates apply to work time only. Never update the third-party booking form.
document.querySelectorAll('[data-estimate]').forEach(box=>{
  const input=box.querySelector('input[type=range]');
  const controls=box.querySelector('[data-controls]');
  const time=box.querySelector('[data-duration]');
  const minus=box.querySelector('[data-minus]');
  const plus=box.querySelector('[data-plus]');
  const presets=box.querySelectorAll('[data-minutes]');
  const price=box.querySelector('output');
  const note=box.querySelector('.quote-note');
  const initialNote=note.textContent;
  const call=box.querySelector('.quote-call');
  const amount=n=>String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0');
  function render(){
    const service=box.querySelector('[name=service-type]:checked');
    const rate=Number(service.dataset.rate);
    const byTime=Number.isFinite(rate) && rate>0;
    controls.hidden=!byTime;
    call.hidden=byTime;
    box.querySelector('.total').hidden=false;
    if(!byTime){
      price.textContent='Після огляду';
      note.textContent='Орієнтир для фарбування капота зовні — 8 000–10 000 грн або більше залежно від стану деталі. Остаточну суму визначимо за фактичним обсягом робіт і витратами матеріалів.';
      return;
    }
    note.textContent=initialNote;
    const m=input.valueAsNumber, h=Math.floor(m/60);
    const duration=[h && h+' год',m%60 && m%60+' хв'].filter(Boolean).join(' ');
    time.textContent=duration;
    input.setAttribute('aria-valuetext',duration);
    input.style.setProperty('--fill',((m-input.min)/(input.max-input.min)*100)+'%');
    minus.disabled=m<=+input.min;
    plus.disabled=m>=+input.max;
    presets.forEach(p=>p.setAttribute('aria-pressed',String(+p.dataset.minutes===m)));
    price.textContent=(service.hasAttribute('data-from')?'від ':'≈ ')+amount(rate*m/60)+' грн';
  }
  input.addEventListener('input',render);
  box.querySelectorAll('input[type=radio]').forEach(r=>r.addEventListener('change',render));
  minus.addEventListener('click',()=>{input.stepDown();render()});
  plus.addEventListener('click',()=>{input.stepUp();render()});
  presets.forEach(btn=>btn.addEventListener('click',()=>{input.value=btn.dataset.minutes;render()}));
  window.addEventListener('pageshow',render);
  render();
});
