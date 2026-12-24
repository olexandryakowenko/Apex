// Public website only. No RO App API credentials are used here.
const menu = document.querySelector('.menu');
if (menu) {
  document.addEventListener('click', event => {
    if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
}
const request = document.querySelector('#request');
if (request) {
  const form = document.querySelector('#leadForm');
  const btn = form.querySelector('button');
  const info = document.querySelector('#available');
  const status = document.querySelector('#leadStatus');
  const api = 'https://apex-95tz.onrender.com/api/';
  let checking = false, done = false;
  async function send(path, options, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(api + path, { ...options, cache:'no-store', redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', signal:controller.signal });
      return res.ok && (await res.json()).ok === true;
    } finally { clearTimeout(timer); }
  }
  async function checkService() {
    if (checking || !form.hidden || done) return;
    checking = true;
    info.textContent = 'Перевіряємо зв’язок із сервісом…';
    try {
      if (!await send('health',{},8000)) throw new Error();
      info.textContent = '';
      request.hidden = false;
      form.hidden = false;
    } catch {
      info.textContent='Зараз форма дзвінка недоступна. Зателефонуйте нам або скористайтеся онлайн-записом вище.';
    } finally { checking=false; }
  }
  function showCallback() {
    if (location.hash === '#callback') { request.open = true; checkService(); }
  }
  if ('IntersectionObserver' in window) {
    const observer=new IntersectionObserver(rows=>{
      if (rows.some(r=>r.isIntersecting)) { observer.disconnect(); checkService(); }
    });
    observer.observe(document.querySelector('#callback'));
  } else { checkService(); }
  showCallback();
  addEventListener('hashchange',showCallback);
  document.querySelector('.callbacklink').addEventListener('click', () => {request.open=true; checkService();});
  form.addEventListener('input', e=>e.target.setCustomValidity(''));
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if (btn.disabled || done || form.hidden) return;
    const values=Object.fromEntries(new FormData(form));
    const stripped=values.phone.replace(/[\s()\-]/g,'');
    if (!values.name.trim()) form.elements.namedItem('name').setCustomValidity('Вкажіть ім’я.');
    if (!/^(0\d{9}|\+?380\d{9}|\+[1-9]\d{7,14})$/.test(stripped))
      form.elements.namedItem('phone').setCustomValidity('Вкажіть номер у форматі 0XX XXX XX XX або з кодом країни.');
    if (!form.reportValidity()) return;
    btn.disabled=true;
    status.textContent='Надсилаємо запит…';
    const fields = [...form.querySelectorAll('input, textarea')];
    fields.forEach(f=>f.readOnly=true);
    try {
      const ok = await send('lead',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({...values,phone:stripped,name:values.name.trim()})},20000);
      if (!ok) throw new Error();
      done=true;
      form.hidden=true;
      form.reset();
      status.textContent='Запит на дзвінок прийнято. Майстер зателефонує, щоб узгодити час візиту.';
    } catch {
      status.textContent='Підтвердження не надійшло. Щоб уникнути повторної заявки, уточніть її статус телефоном.';
      fields.forEach(f=>f.readOnly=false);
      btn.disabled=false;
    }
    status.focus();
  });
}
