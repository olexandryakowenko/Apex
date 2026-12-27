'use strict';
// Owner dashboard. All API calls use the same in-memory session as the editor.
window.createAnalyticsUI = function createAnalyticsUI({api,canView}) {
  const $=id=>document.getElementById(id);
  const choices=Array.from($('ranges').querySelectorAll('button'));
  const day=86400000;
  const asDate=value=>new Date(value+'T00:00:00Z');
  const iso=date=>date.toISOString().slice(0,10);
  const displayDate=(value,year=true)=>asDate(value).toLocaleDateString('uk-UA',{
    timeZone:'UTC',day:'2-digit',month:'2-digit',...(year?{year:'numeric'}:{})
  });
  function today(){
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'})
      .formatToParts(new Date());
    return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
  }
  function isDay(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+asDate(value)) && iso(asDate(value))===value;
  }
  const quantity=new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2});
  const num=value=>Number.isFinite(value)?quantity.format(value):'—';
  const amount=value=>Number.isFinite(value)?num(value)+' грн':'—';
  const node=(tag,cls='',value)=>{
    const el=document.createElement(tag);
    if(cls) el.className=cls;
    if(value!==undefined) el.textContent=value;
    return el;
  };
  const metrics={visitors:'Відвідувачі',leads:'Заявки',orders:'Замовлення'};
  const notes={
    RATE_LIMIT:'RO App обмежив частоту запитів. Зачекайте й повторіть спробу.',
    UNAUTHORIZED:'Перевірте ключ API RO App.',
    FORBIDDEN:'Перевірте права працівника на перегляд звернень і замовлень у RO App.',
    CONNECTION:'Немає зв’язку з RO App. Повторіть спробу пізніше.',
    GROUPS:'Не вдалося визначити групи статусів замовлень RO App. Збережено попередні суми.',
    RESPONSE:'RO App не підтвердив результат. Повторіть спробу пізніше.',
    PARTIAL:'Отримано лише частину даних RO App.',
    CONFIG:'Перевірте налаштування підключення RO App на сервері.'
  };
  const states={ok:'RO App оновлено',busy:'Оновлення RO App',idle:'RO App очікує',partial:'RO App · частково',error:'RO App · збій',disabled:'RO App вимкнено'};
  let active=false, epoch=0, version=0, report=null, timer;
  let loading=false, sending=false, polled=0, checkSync=false, lastAttempt=0;
  let range='30', from='', to='', metric='visitors', selectedDay='', expanded=false;
  let pendingUntil=0, cooldownUntil=0, error='', note='';
  const visible=()=>active && canView();
  const current=id=>visible() && version===id;
  const syncTime=()=>Date.parse(report?.sync.lastSuccess);
  function period(){
    $('statsPeriod').textContent=(from===to?displayDate(from):displayDate(from)+' – '+displayDate(to))+' · Київ';
  }
  function choose(value) {
    for (const el of choices) el.setAttribute('aria-pressed',String(el.dataset.range===value));
    const custom=value==='custom';
    $('statsDates').hidden=!custom;
    $('statsFrom').max=$('statsTo').max=today();
    $('statsValidation').className='';
    $('statsValidation').textContent='До 90 днів включно';
    if (custom) {
      $('statsFrom').value=from; $('statsTo').value=to;
      return;
    }
    const end=today();
    const start=value==='month'?end.slice(0,8)+'01':iso(new Date(+asDate(end)-(value==='today'?0:Number(value)-1)*day));
    setRange(value,start,end);
  }
  function setRange(key,start,end) {
    const changed=from!==start || to!==end;
    note='';
    range=key; from=start; to=end;
    if (changed) {
      selectedDay=''; expanded=false;
      $('statsData').replaceChildren();
    }
    period();
    polled=0;
    void read();
  }
  for (const el of choices) el.addEventListener('click',()=>{ if(visible()) choose(el.dataset.range); });
  $('statsDates').addEventListener('submit',event=>{
    event.preventDefault();
    if (!visible()) return;
    const a=$('statsFrom').value, b=$('statsTo').value;
    let problem='';
    if(!isDay(a)||!isDay(b)) problem='Вкажіть обидві дати.';
    else if(a>b) problem='Дата початку має бути ранішою або збігатися з кінцевою.';
    else if(b>today()) problem='Оберіть період не пізніше сьогодні.';
    else if((asDate(b)-asDate(a))/day>=90) problem='Виберіть до 90 днів включно.';
    $('statsValidation').className=problem?'bad':'';
    $('statsValidation').textContent=problem||'До 90 днів включно';
    if(!problem) setRange('custom',a,b);
  });

  function kpi(label,value,description) {
    const box=node('div','stat');
    box.append(node('span','',label),node('strong','',value),node('small','',description));
    return box;
  }
  function conversion(label,count,base,summary) {
    const result=node('div','stat-ratio'), line=node('div','ratio-title');
    const pct=base>0?count/base*100:null;
    line.append(node('b','',label),node('strong','',pct===null?'—':num(pct)+' %'));
    const track=node('div','ratio-track'),bar=node('i');
    bar.style.width=Math.max(0,Math.min(100,pct||0))+'%';
    track.append(bar);
    result.append(line,track,node('small','',base>0?summary+' · '+num(count)+' із '+num(base):'Немає даних для розрахунку'));
    return result;
  }
  function financial(label,value,missing,closed) {
    const available=Number.isFinite(value);
    let caption=closed?'За закритими замовленнями':'Немає закритих замовлень';
    if(!available && closed) caption='Немає даних RO App';
    if(missing>0) caption=(available?'Часткова сума. ':'')+'Без даних — '+num(missing)+' із '+num(closed);
    const block=kpi(label,amount(value),caption);
    if(missing) block.lastChild.className='missing';
    if(value<0) block.querySelector('strong').className='bad';
    return block;
  }
  function table(days) {
    const details=node('details','daily-table');
    details.open=expanded;
    details.addEventListener('toggle',()=>{if(details.isConnected) expanded=details.open;});
    details.append(node('summary','','Показники за днями'));
    const wrap=node('div','table-scroll'),table=node('table');
    wrap.tabIndex=0; wrap.setAttribute('aria-label','Щоденна статистика'); wrap.setAttribute('role','region');
    const heading=table.createTHead().insertRow();
    for (const title of ['День','Відвідувачі','Перегляди','Заявки','Із замовленнями','Замовлення','Закрито','Виручка, грн','Валовий прибуток, грн'])
      heading.append(node('th','',title));
    const body=table.createTBody();
    for (const row of days.slice().reverse()) {
      const tr=body.insertRow();
      tr.append(node('th','',displayDate(row.date,false)));
      for(const key of ['visitors','views','leads','converted','orders','closed','revenue','profit']) {
        const missing=(key==='profit' && row.unknownProfit) || (key==='revenue' && row.unknownRevenue);
        const partial=missing>0 && Number.isFinite(row[key]);
        tr.append(node('td',partial?'missing':'',num(row[key])+(partial?'*':'')));
      }
    }
    wrap.append(table);details.append(wrap);
    if(days.some(d=>d.unknownProfit||d.unknownRevenue))
      details.append(node('small','','* Сума охоплює лише замовлення з відомим значенням. Прочерк означає, що сума невідома.'));
    return details;
  }

  function chart(days) {
    const panel=node('div','daily'), head=node('div','daily-head'), tabs=node('div','metric-tabs');
    const plot=node('div','plot'),bars=node('div','daily-bars'),scale=node('div','daily-scale');
    const dates=node('div','daily-axis'), label=node('div','daily-label');
    head.append(node('h2','','Динаміка за днями'),tabs);
    plot.append(scale,bars);
    panel.append(head,plot,dates,label,table(days));
    // Only the active bar is tabbable. Arrow keys move between dates.
    function select(i,focus=false) {
      const row=days[i]; selectedDay=row.date;
      const old=bars.querySelector('[aria-pressed=true]');
      if(old) {old.tabIndex=-1;old.setAttribute('aria-pressed','false');}
      const el=bars.children[i];
      el.tabIndex=0;el.setAttribute('aria-pressed','true');
      if(focus) el.focus({preventScroll:true});
      label.replaceChildren(node('b','',displayDate(row.date)),node('span','',metrics[metric]+' · '+num(row[metric])));
    }
    function draw() {
      for (const el of tabs.children) el.setAttribute('aria-pressed',String(el.dataset.metric===metric));
      const hi=Math.max(1,...days.map(d=>d[metric]));
      const unit=10**Math.max(0,Math.floor(Math.log10(hi))-1);
      const max=Math.ceil(hi/unit)*unit;
      const axis=new Intl.NumberFormat('uk-UA',{notation:'compact',maximumFractionDigits:1});
      scale.replaceChildren(node('span','',axis.format(max)),node('span','',max%2?'':axis.format(max/2)),node('span','','0'));
      bars.replaceChildren();
      const indices=new Set([0,Math.floor((days.length-1)/2),days.length-1]);
      dates.replaceChildren(...[...indices].map(i=>node('span','',displayDate(days[i].date,false))));
      days.forEach((row,i)=>{
        const bar=node('button');bar.type='button';bar.tabIndex=-1;
        bar.setAttribute('aria-label',displayDate(row.date)+', '+metrics[metric]+' '+num(row[metric]));
        bar.setAttribute('aria-pressed','false');
        const fill=node('span');
        fill.style.height=(100*row[metric]/max)+'%';
        if (row[metric]>0) fill.style.minHeight='2px';
        bar.append(fill);
        bar.onclick=()=>select(i);
        bar.onpointerenter=e=>{if(e.pointerType==='mouse' && !bars.contains(document.activeElement)) select(i);};
        bar.onkeydown=e=>{
          const dest={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:days.length-1}[e.key];
          if (Number.isInteger(dest)) { e.preventDefault();select(Math.min(days.length-1,Math.max(0,dest)),true); }
        };
        bars.append(bar);
      });
      const prev=days.findIndex(r=>r.date===selectedDay);
      select(prev<0?days.length-1:prev);
    }
    for (const [key,text] of Object.entries(metrics)) {
      const toggle=node('button','',text); toggle.dataset.metric=key; toggle.type='button';
      toggle.onclick=()=>{metric=key;draw();};tabs.append(toggle);
    }
    draw();
    return panel;
  }

  function render() {
    const t=report.totals;
    const days=report.daily.filter(d=>isDay(d.date)&&d.date>=from&&d.date<=to)
      .sort((a,b)=>a.date.localeCompare(b.date));
    const root=document.createDocumentFragment();
    const since=report.trackingSince;
    if (isDay(since) && from<since)
      root.append(node('p','stat-hint','Облік на сайті розпочато '+displayDate(since)+'. За попередні дні даних немає.'));
    if (!t.visitors && !t.views && !t.leads && !t.orders) {
      const blank=node('div','panel empty-stats');
      blank.append(node('h2','','За цей період ще немає даних'),
        node('p','','Після перших відвідувань тут з’являться перегляди й заявки на дзвінок. Спробуйте вибрати інші дати.'));
      root.append(blank);
    } else {
      const summary=node('div','panel stats-summary'),counts=node('div','stats-counts');
      counts.append(kpi('Відвідувачі',num(t.visitors),'Перегляди · '+num(t.views)),
        kpi('Заявки',num(t.leads),'На зворотний дзвінок'),
        kpi('Замовлення',num(t.orders),'Без скасованих'),
        kpi('Закрито',num(t.closed),'Успішно виконано'));
      const ratios=node('div','stats-ratios');
      ratios.append(conversion('Візит → заявка',t.applicants,t.visitors,'Браузери із заявкою'),
        conversion('Заявка → замовлення',t.converted,t.leads,'Заявки із замовленням'));
      summary.append(counts,ratios); root.append(summary);
      const finance=node('div','panel stats-finance');
      finance.append(financial('Виручка',t.revenue,t.unknownRevenue,t.closed),
        financial('Валовий прибуток',t.profit,t.unknownProfit,t.closed));
      if(Number.isFinite(t.netProfit)) finance.append(financial('Чистий прибуток',t.netProfit,t.unknownNet,t.closed));
      root.append(finance);
      const note=node('p','stats-note','За датою заявки, включно з пізнішими закриттями.'+
        (!Number.isFinite(t.netProfit)?' Даних про чистий прибуток немає.':''));
      root.append(note);
      if(t.unlinked>0)root.append(node('p','stat-hint','Заявок без підтвердженого звернення в RO App — '+num(t.unlinked)+'.'));
      const trackedDays=days.filter(d=>!isDay(since)||d.date>=since);
      if(trackedDays.length) root.append(chart(trackedDays));
    }
    $('statsData').replaceChildren(root);
  }

  function status() {
    const sync=report?.sync;
    const busy=sending || !error && (pendingUntil>Date.now() || sync?.state==='busy' && polled<10);
    const state=busy?'busy':sync?.state;
    $('statsSync').textContent=state==='busy'&&polled>=10?'RO App ще оновлюється':states[state]||'RO App';
    $('statsSync').dataset.state=state||'';
    $('statsLast').textContent=Number.isFinite(syncTime())?'Останній успіх · '+new Date(syncTime()).toLocaleString('uk-UA',{
      timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'
    }):sync?'Ще не синхронізовано':'';
    $('statsRefresh').disabled=busy||loading;
    $('statsRefresh').classList.toggle('working',busy||loading);
    $('statsLoading').hidden=!loading || $('statsData').childElementCount>0;
    const code=Object.hasOwn(notes,sync?.code)?notes[sync.code]:null;
    const reason=code||({partial:notes.PARTIAL,error:notes.RESPONSE,disabled:'Синхронізацію з RO App вимкнено. Показано збережені дані.'}[state]);
    $('statsAlert').textContent=error||(busy?'':reason||note)||'';
    $('statsAlert').hidden=!$('statsAlert').textContent;
  }

  function schedule() {
    clearTimeout(timer);
    if(!visible() || sending || polled>=10) return;
    const wait=Math.max(0,pendingUntil-Date.now());
    if(wait || report?.sync.state==='busy') {
      timer=setTimeout(()=>{polled++;void read();},wait||Math.min(5000,2000+polled*500));
    }
  }
  async function read() {
    if(!visible()) return;
    const id=++version;
    clearTimeout(timer);
    loading=true; error='';status();
    let auto=false;
    try {
      const data=await api('/analytics?from='+from+'&to='+to);
      if (!current(id)) return;
      if (data?.from!==from || data?.to!==to || !data.totals || !Array.isArray(data.daily) || !data.sync)
        throw new Error('INCOMPLETE');
      report=data;
      render();
      if(checkSync) {
        checkSync=false;
        auto=Date.now()-lastAttempt>=300000 && !['disabled','busy'].includes(data.sync.state) &&
          (!Number.isFinite(syncTime()) || Date.now()-syncTime()>=300000);
      }
    } catch(e) {
      if(!current(id))return;
      error=e.status===403?'Статистика доступна лише власнику.':
        e.status===429?'Забагато запитів. Зачекайте й натисніть «Оновити».':
        e.status===400?'Сервер не прийняв період. Перевірте дати.':
        'Не вдалося оновити дані. Повторіть спробу кнопкою «Оновити».';
    } finally {
      if(current(id)) { loading=false;status(); }
    }
    if(current(id)) {
      if(auto) void synchronize();
      else if(!error) schedule();
    }
  }
  async function synchronize() {
    if(!visible()||sending||loading) return;
    const session=epoch;
    error=''; note=''; polled=0;
    if(!report || report.sync.state==='disabled' || cooldownUntil>Date.now() || report.sync.state==='busy') {
      if (cooldownUntil>Date.now() && report?.sync.state!=='busy')
        note='RO App можна синхронізувати раз на хвилину.';
      await read();return;
    }
    lastAttempt=Date.now();sending=true;status();
    try {
      const response=await api('/analytics/sync','POST',{});
      if (session!==epoch || !canView()) return;
      if(response.state==='busy') {
        pendingUntil=Date.now()+2000;cooldownUntil=Date.now()+60000;
      } else if(response.state==='cooldown') {
        cooldownUntil=Date.now()+60000;
        note='RO App уже оновлювали. Наступна синхронізація можлива за хвилину.';
      } else if(response.state!=='disabled') throw new Error('INCOMPLETE');
    } catch(e) {
      if (session!==epoch || !canView())return;
      error=e.status===429?'Зачекайте хвилину перед повторною спробою.':'Не вдалося запустити синхронізацію RO App. Повторіть спробу.';
    } finally {
      if(session===epoch) {
        sending=false;
        if(visible()) {
          status();
          if(!error) {
            if(pendingUntil>Date.now())schedule();
            else void read();
          }
        }
      }
    }
  }
  $('statsRefresh').addEventListener('click',()=>void synchronize());
  function open(){
    if(!canView())return;
    active=true;polled=0;note='';checkSync=true;
    if(range==='custom') {choose('custom');void read();}
    else choose(range);
  }
  function close(){
    active=false;version++;clearTimeout(timer);loading=false;
  }
  function clear(){
    close();epoch++;report=null;
    checkSync=sending=expanded=false;
    range='30';metric='visitors';polled=pendingUntil=cooldownUntil=lastAttempt=0;
    from=to=selectedDay=error=note='';
    $('statsData').replaceChildren();
    for(const id of ['statsSync','statsLast','statsPeriod','statsAlert','statsValidation']) $(id).textContent='';
    $('statsDates').reset();$('statsDates').hidden=true;
    $('statsAlert').hidden=$('statsLoading').hidden=true;
    $('statsRefresh').classList.remove('working');
    $('analytics').querySelector('.stats-help').open=false;
  }
  return {open,close,clear};
};
