(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const all = query => Array.from(document.querySelectorAll(query));
  const site = 'https://apex-95tz.onrender.com/api/admin';
  const rateNames = { mechanic:'Слюсарні роботи', electric:'Автоелектрика', engine:'Робота моториста' };
  const colorNames = { accent:'Акцент', background:'Тло', surface:'Панелі', text:'Текст' };
  const seasonNames = {none:'Без ефекту',snow:'Сніг',halloween:'Гелловін',summer:'Літо'};
  const palettes = {
    'APEX':['#ff8045','#0b0e11','#151b20','#f5f6f8'],
    'Лід':['#77caff','#08111c','#15283a','#eff7ff'],
    'Хвоя':['#74e1b4','#0b1613','#142e25','#effaf4'],
    'Бурштин':['#ffc55a','#15130f','#2b251a','#fff8ec'],
    'Слива':['#ceafff','#13111c','#28223a','#f6f1ff'],
    'Світло':['#b33e0c','#ffffff','#edf0f3','#16202a']
  };
  const tabs = all('[data-tab]');
  const money = n => new Intl.NumberFormat('uk-UA',{maximumFractionDigits:2}).format(n)+' грн';
  function button(text, fn, className='') {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = text; el.className = className;
    el.addEventListener('click', fn);
    return el;
  }
  // Login and credentials live only in this page's memory.
  let token='', account=null, generation=0, snapshot=null;
  let dirty=false, saving=false, conflict=false, userBusy=false, loadedUsers=false;
  let season='none', activeTab='rates', mapTimer, invalid=null;

  async function api(path, method='GET', data) {
    const auth=token, current=generation;
    const headers = {Accept:'application/json'};
    if (data !== undefined) headers['Content-Type']='application/json';
    if (auth) headers.Authorization='Bearer '+auth;
    const controller=new AbortController();
    const loggingIn=path==='/login';
    const timer=setTimeout(()=>controller.abort(),loggingIn?65000:25000);
    const waiting=loggingIn?setTimeout(()=>{
      $('loginWait').textContent='Сервер може запускатися після простою. Зачекайте до хвилини, повторно натискати не потрібно.';
    },5000):null;
    try {
      const response=await fetch(site+path,{
        method,headers,body:JSON.stringify(data),signal:controller.signal,
        referrerPolicy:'no-referrer',credentials:'omit',redirect:'error',cache:'no-store'
      });
      const payload=await response.json().catch(()=>null);
      if (current!==generation) throw new Error('STALE');
      if (response.status===401 && auth) {
        signOut('Сеанс завершився. Увійдіть ще раз.');
        throw new Error('STALE');
      }
      if (!response.ok) throw Object.assign(new Error('API'),{status:response.status});
      if (!payload) throw new Error('EMPTY');
      return payload;
    } finally {
      clearTimeout(timer);
      if (loggingIn) { clearTimeout(waiting); $('loginWait').textContent=''; }
    }
  }
  const analytics=window.createAnalyticsUI?.({api,canView:()=>Boolean(token && account?.owner)});
  function describe(error) {
    if (error.message==='STALE') return '';
    return ({
      400:'Перевірте формат введених даних.',
      401:'Перевірте нікнейм і пароль.',
      403:'Бракує прав для виконання цієї дії.',
      409:'Цей нікнейм уже використовується.',
      429:'Забагато запитів. Зачекайте й повторіть спробу.',
      503:'Сервіс тимчасово недоступний. Повторіть спробу.'
    })[error.status] || 'Немає відповіді сервера. Перевірте з’єднання й повторіть спробу.';
  }
  function reveal(field,visible) {
    $(field).type=visible?'text':'password';
    const toggle=document.querySelector('[data-reveal="'+field+'"]');
    toggle.setAttribute('aria-pressed',String(visible));
    toggle.setAttribute('aria-label',visible?'Приховати пароль':'Показати пароль');
  }
  all('[data-reveal]').forEach(el=>el.addEventListener('click',()=>{
    const field=el.dataset.reveal;
    reveal(field,$(field).type==='password');
  }));
  function signOut(message='') {
    generation++; token=''; account=null; snapshot=null;
    analytics?.clear();
    document.querySelector('[data-tab=analytics]').hidden=true;
    $('analytics').hidden=true;
    dirty=saving=conflict=userBusy=loadedUsers=false;
    clearTimeout(mapTimer);
    $('mapPreview').removeAttribute('src');
    window.ApexSeason?.mount($('previewSeason'),'none');
    $('gate').hidden=false;
    $('workspace').hidden=$('loading').hidden=$('account').hidden=true;
    $('settingsForm').reset(); $('addUserForm').reset(); $('loginForm').reset();
    $('usersList').replaceChildren(); $('userError').textContent='';
    $('who').textContent=$('member').textContent='';
    reveal('password',false); reveal('newPassword',false);
    $('logoutBtn').disabled=false;
    $('loginStatus').textContent=message;
    $('username').focus();
  }
  $('logoutBtn').addEventListener('click',()=>{
    if (dirty && !confirm('Вийти без збереження змін?')) return;
    void api('/logout','POST',{}).catch(()=>{});
    signOut();
  });
  $('loginForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if ($('loginBtn').disabled) return;
    $('loginStatus').textContent=''; $('loginBtn').disabled=true;
    $('loginBtn').textContent='Вхід…';
    try {
      const data=await api('/login','POST',{username:$('username').value.trim(),password:$('password').value});
      if (typeof data.token!=='string' || !data.token || !data.username) throw new Error('LOGIN');
      token=data.token;
      account={username:data.username,owner:data.owner===true};
      $('password').value=''; reveal('password',false);
      $('who').textContent=account.username;
      $('member').textContent=account.owner?'Права власника':'Права адміністратора';
      document.querySelector('[data-tab=users]').hidden=!account.owner;
      document.querySelector('[data-tab=analytics]').hidden=!account.owner||!analytics;
      $('account').hidden=false; $('gate').hidden=true;
      await load();
    } catch (error) { $('loginStatus').textContent=describe(error); }
    finally { $('loginBtn').disabled=false; $('loginBtn').textContent='Увійти →'; }
  });

  function tab(name) {
    if (['users','analytics'].includes(name) && !account?.owner) return;
    if (name==='analytics' && !analytics) return;
    activeTab=name;
    for (const el of tabs) {
      if (el.dataset.tab===name) el.setAttribute('aria-current','page');
      else el.removeAttribute('aria-current');
    }
    $('settingsForm').hidden=name==='users'||name==='analytics';
    all('[data-section]').forEach(el=>el.hidden=el.id!==name);
    if (name==='analytics') analytics.open();
    else analytics?.close();
    if (name==='users' && !loadedUsers) void manageUsers();
    if (name!=='users') { $('newPassword').value=''; reveal('newPassword',false); }
    if (name==='contacts') refreshMap();
    window.ApexSeason?.mount($('previewSeason'),name==='appearance'?season:'none');
    window.scrollTo(0,0);
  }
  tabs.forEach(el=>el.addEventListener('click',()=>tab(el.dataset.tab)));

  for (const [key,label] of Object.entries(rateNames)) {
    const row=document.createElement('div');
    row.className='rate-grid';
    row.innerHTML='<label for="'+key+'">'+label+'</label>'+
      '<div class="money"><input type="text" inputmode="numeric" autocomplete="off" required id="'+key+'" aria-label="'+label+', грн за нормо-годину"></div>'+
      '<output id="'+key+'Result" for="'+key+' hours"></output>';
    $('rateRows').append(row);
  }
  function number(s) {
    s=s.trim().replace(',','.');
    return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)?Number(s):NaN;
  }
  function showExamples() {
    const hours=number($('hours').value);
    const valid=hours>0 && hours<=999;
    $('sampleHours').textContent=valid?hours.toLocaleString('uk-UA'):'—';
    $('hours').setAttribute('aria-invalid',String(!valid));
    $('hours').title='Кількість нормо-годин до 999';
    for (const key of Object.keys(rateNames)) {
      const raw=$(key).value;
      const good=/^\d{1,5}$/.test(raw) && Number(raw)>0;
      $(key+'Result').textContent=good && valid?
        (key==='electric'?'від ':'')+money(Math.round(Number(raw)*hours*100)/100):'—';
      if (key==='mechanic') $('sampleRate').textContent=good?money(Number(raw))+' / год':'—';
    }
  }
  $('hours').addEventListener('input',showExamples);
  $('hours').addEventListener('blur',()=>{
    if ($('hours').getAttribute('aria-invalid')==='true') $('hours').value='1,5';
    showExamples();
  });
  function uaPhone(value) {
    const raw=value.replace(/[\s()-]/g,'');
    if (/^0\d{9}$/.test(raw)) return '+38'+raw;
    if (/^\+?380\d{9}$/.test(raw)) return '+'+raw.replace(/^\+/,'');
    return null;
  }
  const phoneValues=()=>all('#phones input').map(el=>el.value);
  function renderPhones(values) {
    $('phones').replaceChildren();
    values.forEach((v,i)=>{
      const row=document.createElement('div'), id='phone'+(i+1);
      row.innerHTML='<label for="'+id+'">'+(i?'Телефон '+(i+1):'Основний телефон')+'</label>'+
        '<div class="paired"><input type="tel" id="'+id+'" required autocomplete="off" maxlength="25" placeholder="+380 XX XXX XX XX"></div>';
      const input=row.querySelector('input');
      input.value=v;
      input.addEventListener('blur',()=>{
        if (uaPhone(input.value)) input.value=uaPhone(input.value);
      });
      if (values.length>1) {
        const remove=button('×',()=>{
          renderPhones(phoneValues().filter((_,j)=>i!==j));
          edit(); $('phone1').focus();
        },'remove');
        remove.setAttribute('aria-label','Вилучити телефон '+(i+1));
        row.querySelector('.paired').append(remove);
      }
      $('phones').append(row);
    });
    $('addPhone').hidden=values.length>=3;
  }
  $('addPhone').addEventListener('click',()=>{
    const values=phoneValues();
    if (values.length>=3) return;
    renderPhones([...values,'']); edit();
    $('phone'+(values.length+1)).focus();
  });
  function refreshMap() {
    clearTimeout(mapTimer);
    const lat=number($('lat').value), lng=number($('lng').value);
    const ok=Math.abs(lat)<=90 && Math.abs(lng)<=180;
    $('mapPreview').hidden=!ok;
    $('mapStatus').hidden=ok;
    if (!ok) { $('mapLink').removeAttribute('href'); $('mapPreview').removeAttribute('src'); return; }
    const pin=lat+','+lng;
    $('mapLink').href='https://www.google.com/maps/dir/?api=1&destination='+pin;
    mapTimer=setTimeout(()=>{
      const url='https://www.google.com/maps?q='+pin+'&z=17&hl=uk&output=embed';
      if (activeTab==='contacts' && $('mapPreview').src!==url) $('mapPreview').src=url;
    },550);
  }

  function hex(value) {
    const raw=value.trim().toLowerCase();
    return /^#?[a-f0-9]{6}$/.test(raw)?'#'+raw.replace('#',''):null;
  }
  function contrast(a,b) {
    function l(c) {
      const [r,g,b]=c.slice(1).match(/../g).map(s=>parseInt(s,16)/255)
        .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      return .2126*r+.7152*g+.0722*b;
    }
    const x=l(a),y=l(b);
    return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
  }
  const colorKeys=Object.keys(colorNames);
  function setColors(values) {
    colorKeys.forEach((k,i)=>{ $(k).value=$(k+'Picker').value=values[i]; });
  }
  for (const [k,name] of Object.entries(colorNames)) {
    const row=document.createElement('div');
    row.className='color';
    row.innerHTML='<label for="'+k+'">'+name+'</label>'+
      '<input type="color" id="'+k+'Picker" aria-label="'+name+', вибрати колір">'+
      '<input type="text" id="'+k+'" maxlength="7" autocomplete="off" spellcheck="false" aria-label="'+name+', HEX">';
    $('colors').append(row);
    $(k+'Picker').addEventListener('input',()=>$(k).value=$(k+'Picker').value);
    $(k).addEventListener('input',()=>{ if (hex($(k).value)) $(k+'Picker').value=hex($(k).value); });
    $(k).addEventListener('blur',()=>{if(hex($(k).value)) $(k).value=hex($(k).value);});
  }
  for (const [name,colors] of Object.entries(palettes)) {
    const el=button(name,()=>{setColors(colors); edit();});
    const dots=document.createElement('span'); dots.className='dots';
    for (const i of [0,2,3]) {
      const dot=document.createElement('i'); dot.style.background=colors[i]; dots.append(dot);
    }
    el.dataset.palette=name; el.prepend(dots); $('palettes').append(el);
  }
  for (const [k,name] of Object.entries(seasonNames)) {
    const el=button(name,()=>{
      season=k; window.ApexSeason?.mount($('previewSeason'),season); edit();
      const overlap=$('preview').getBoundingClientRect().bottom-$('actions').getBoundingClientRect().top;
      if (overlap>0) window.scrollBy(0,overlap+14);
    });
    el.dataset.season=k; $('seasons').append(el);
  }
  function showTheme(theme) {
    const {accent,background,surface,text}=theme, preview=$('preview').style;
    all('[data-season]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.season===season)));
    all('[data-palette]').forEach(el=>el.setAttribute('aria-pressed',
      String(colorKeys.every((k,i)=>theme[k]===palettes[el.dataset.palette][i]))));
    if (!colorKeys.every(k=>theme[k])) {
      $('contrast').className='bad';
      $('contrast').textContent='Для кожного кольору введіть 6 знаків HEX, наприклад #ff8045.';
      return;
    }
    const black=contrast(accent,'#000000')>=contrast(accent,'#ffffff');
    for (const [key,value] of Object.entries({page:background,copy:text,surface,hot:accent,button:black?'#000':'#fff'}))
      preview.setProperty('--'+key,value);
    const textScore=Math.min(contrast(text,background),contrast(text,surface));
    const accentScore=Math.min(contrast(accent,background),contrast(accent,surface));
    const bad=textScore<4.5||accentScore<3;
    $('contrast').className=bad?'bad':'';
    const format=n=>(Math.floor(n*100)/100).toLocaleString('uk-UA');
    $('contrast').textContent='Контраст тексту '+format(textScore)+'∶1, акценту '+format(accentScore)+'∶1.'+
      (bad?' Потрібно щонайменше 4,5∶1 для тексту і 3∶1 для акценту на обох фонах.':'');
    return textScore<4.5?'text':accentScore<3?'accent':null;
  }

  function collect() {
    invalid=null;
    function check(id,ok,message) {
      $(id).setAttribute('aria-invalid',String(!ok));
      if (!ok && !invalid) invalid={id,message};
    }
    const rates={};
    for (const key of Object.keys(rateNames)) {
      const value=$(key).value.trim();
      check(key,/^\d{1,5}$/.test(value)&&Number(value)>0,'Вкажіть цілу ставку від 1 до 99 999 грн.');
      rates[key]=Number(value);
    }
    const phones=phoneValues().map(uaPhone);
    phones.forEach((phone,i)=>check('phone'+(i+1),phone && phones.indexOf(phone)===i,
      phone?'Номери телефонів мають бути різними.':'Введіть український номер у форматі +380 XX XXX XX XX.'));
    const email=$('email').value.trim(),locality=$('locality').value.trim(),street=$('street').value.trim();
    const lat=number($('lat').value),lng=number($('lng').value);
    check('email',email===''||(!email.includes('..') && !email.includes('.@') &&
      /^[a-z0-9_+-][a-z0-9_.+-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)),'Перевірте адресу електронної пошти.');
    for(const [k,v] of Object.entries({locality,street}))
      check(k,v&&!/[<>\p{Cc}\p{Cf}]/u.test(v),'Перевірте населений пункт і вулицю.');
    check('lat',Math.abs(lat)<=90,'Широта має бути від −90 до 90.');
    check('lng',Math.abs(lng)<=180,'Довгота має бути від −180 до 180.');
    const theme={};
    for (const k of colorKeys) {
      theme[k]=hex($(k).value);
      check(k,theme[k]!==null,'Вкажіть колір у форматі #ff8045.');
    }
    theme.season=season;
    const weak=showTheme(theme);
    if (weak) check(weak,false,'Збільште контраст у розділі «Вигляд».');
    showExamples();
    return {rates,phones,email,locality,street,lat,lng,theme};
  }
  function render(settings) {
    for(const k of Object.keys(rateNames)) $(k).value=settings.rates[k];
    for(const k of ['email','locality','street','lat','lng']) $(k).value=settings[k];
    renderPhones(settings.phones);
    season=settings.theme.season;
    setColors(colorKeys.map(k=>settings.theme[k]));
    if (activeTab==='appearance') window.ApexSeason?.mount($('previewSeason'),season);
    if (activeTab==='contacts') refreshMap();
    collect();
  }
  function same(a,b) {
    if (a===b) return true;
    if (!a || !b || typeof a!=='object' || typeof b!=='object') return false;
    return Object.keys(a).every(k=>same(a[k],b[k])) && Object.keys(a).length===Object.keys(b).length;
  }
  function savedTime(){
    const stamp=snapshot?.updatedAt;
    if (!stamp || Number.isNaN(Date.parse(stamp))) return 'Змін немає';
    return 'Оновлено '+new Date(stamp).toLocaleString('uk-UA',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Kyiv'});
  }
  function refresh(message='',state='') {
    if (!snapshot) return;
    $('editor').disabled=saving;
    $('readonly').hidden=snapshot.writable;
    $('recheck').disabled=saving;
    $('saveBtn').disabled=saving||!snapshot.writable||!dirty||!!invalid||conflict;
    $('saveBtn').textContent=saving?'Зберігаємо…':'Зберегти зміни';
    $('resetBtn').disabled=saving||!dirty;
    $('logoutBtn').disabled=saving;
    $('conflict').hidden=!conflict;
    $('reviewError').hidden=!invalid||conflict;
    $('saveStatus').className=conflict||invalid?'bad':state;
    $('saveStatus').textContent=conflict?'Інший адміністратор змінив налаштування. Виберіть версію.':
      invalid?.message || message || (!snapshot.writable?'Лише перегляд':dirty?'Є незбережені зміни':savedTime());
    $('addUser').disabled=userBusy||!snapshot.writable;
    $('newPassword').disabled=$('newUsername').disabled=userBusy||!snapshot.writable;
    all('#usersList button').forEach(el=>el.disabled=userBusy||!snapshot.writable);
  }
  function edit(){
    if (!snapshot || saving) return;
    const value=collect();
    dirty=!!invalid||!same(value,snapshot.settings);
    refresh();
  }
  $('settingsForm').addEventListener('input',e=>{
    if (e.target.id==='hours') return;
    if (['lat','lng'].includes(e.target.id)) refreshMap();
    edit();
  });
  $('reviewError').addEventListener('click',()=>{
    if (!invalid) return;
    const field=$(invalid.id);
    tab(field.closest('[data-section]').id);
    field.focus();
  });
  function apply(data,notice='') {
    if (!data?.settings?.theme || !Array.isArray(data.settings.phones) ||
        !Number.isSafeInteger(data.revision) || typeof data.writable!=='boolean') throw new Error('RESULT');
    snapshot=data;
    dirty=conflict=false;
    render(data.settings);
    refresh(notice,notice?'success':'');
  }
  async function load() {
    $('loading').hidden=false; $('retryLoad').hidden=true;
    $('loadStatus').textContent='Завантажуємо налаштування…';
    try {
      const data=await api('/settings');
      apply(data);
      $('workspace').hidden=false; $('loading').hidden=true;
      tab('rates');
    } catch(error) {
      $('loadStatus').textContent=describe(error); $('retryLoad').hidden=false;
    }
  }
  $('retryLoad').addEventListener('click',load);
  $('resetBtn').addEventListener('click',()=>{if(!saving)apply(snapshot);});
  async function reload(overwrite=false) {
    if (saving) return;
    if (overwrite && !confirm('Замінити всі налаштування на сервері вашою версією? Зміни іншого адміністратора буде втрачено.')) return;
    const wasConflict=conflict;
    saving=true;
    all('#conflict button').forEach(el=>el.disabled=true);
    refresh('Оновлюємо…');
    let result;
    try {
      result=await api('/settings');
      if (wasConflict && !result.writable) throw Object.assign(new Error('READONLY'),{status:503});
      if (!dirty || wasConflict&&!overwrite) apply(result);
      else if (result.revision!==snapshot.revision && !overwrite) {
        snapshot={...snapshot,writable:result.writable}; conflict=true;
      } else { snapshot=result; conflict=false; }
    } catch(error) {
      if (error.message!=='STALE') {
        $('saveStatus').textContent=describe(error);
        $('saveStatus').className='bad';
      }
      return;
    } finally {
      saving=false;
      all('#conflict button').forEach(el=>el.disabled=false);
      if (snapshot) {
        const prev=$('saveStatus').textContent;
        refresh();
        if (!result || !result.writable && wasConflict) $('saveStatus').textContent=prev;
      }
    }
    if (overwrite) await save();
    else if (snapshot && !conflict) edit();
  }
  $('recheck').addEventListener('click',()=>reload());
  $('reloadConflict').addEventListener('click',()=>reload());
  $('keepConflict').addEventListener('click',()=>reload(true));
  async function save(){
    if (!snapshot || saving || conflict || !snapshot.writable) return;
    edit();
    if (!dirty || invalid) return;
    const settings=collect();
    saving=true; refresh('Зберігаємо…');
    let message='',state='';
    try {
      const data=await api('/settings','PUT',{settings,revision:snapshot.revision});
      apply(data); message='Зміни збережено'; state='success';
    } catch(error) {
      if (error.status===409) conflict=true;
      else {message=describe(error); state='bad';}
    } finally {
      saving=false; refresh(message,state);
    }
  }
  $('settingsForm').addEventListener('submit',e=>{e.preventDefault();void save();});
  addEventListener('beforeunload',e=>{if(dirty||saving){ e.preventDefault();e.returnValue=''; }});

  async function manageUsers(method='GET',name='',password='') {
    if (!account?.owner || userBusy || (!snapshot.writable && method!=='GET')) return;
    if(method==='DELETE' && !confirm('Забрати доступ до сайту в адміністратора «'+name+'»?')) return;
    userBusy=true;
    $('userError').textContent=''; $('retryUsers').hidden=true;
    $('usersStatus').textContent='Оновлюємо список…';
    refresh();
    try {
      const path='/users'+(method==='DELETE'?'/'+encodeURIComponent(name):'');
      const data=await api(path,method,method==='POST'?{username:name,password}:undefined);
      if (!Array.isArray(data.users)) throw new Error('RESULT');
      const names=[account.username,...data.users.map(x=>x.username).filter(u=>u!==account.username)];
      $('usersList').replaceChildren();
      for(const [i,username] of names.entries()){
        const row=document.createElement('li'), label=document.createElement('b');
        label.textContent=username; row.append(label);
        if (i===0) {
          const role=document.createElement('small'); role.textContent='Власник'; row.append(role);
        } else {
          const remove=button('Вилучити',()=>manageUsers('DELETE',username));
          remove.setAttribute('aria-label','Вилучити '+username);
          row.append(remove);
        }
        $('usersList').append(row);
      }
      loadedUsers=true;
      $('usersStatus').textContent=method==='POST'?'Доступ надано.':method==='DELETE'?'Доступ вилучено.':'';
      if (method==='POST') { $('addUserForm').reset();reveal('newPassword',false); }
    } catch(error) {
      $('usersStatus').textContent='';
      $(method==='POST'?'userError':'usersStatus').textContent=describe(error);
      $('retryUsers').hidden=false;
    } finally { userBusy=false; refresh(); }
  }
  $('retryUsers').addEventListener('click',()=>manageUsers());
  $('addUserForm').addEventListener('submit',e=>{
    e.preventDefault();
    const name=$('newUsername').value.trim().normalize('NFC'),password=$('newPassword').value;
    if(!/^[a-zA-Zа-щА-ЩьюяЬЮЯіІїЇєЄґҐ0-9_.-]{3,32}$/u.test(name))
      $('userError').textContent='Перевірте символи та довжину нікнейма.';
    else if (!password.trim() || password.length<12 || password.length>128)
      $('userError').textContent='Виберіть пароль із 12–128 символів.';
    else void manageUsers('POST',name,password);
  });
})();
