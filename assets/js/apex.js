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

// A single form and submission state serve the header dialog and the inline #callback.
(() => {
  const trigger = document.querySelector('.call-request');
  const request = document.querySelector('#request');
  if (!trigger && !request) return;
  if (trigger && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try {
      if (!sessionStorage.getItem('apex-call-hint')) {
        trigger.classList.add('ring-once');
        sessionStorage.setItem('apex-call-hint','1');
      }
    } catch { /* Private browsing can disable storage. */ }
  }

  const fields = document.createElement('div');
  fields.className = 'callback-fields';
  fields.innerHTML = `
    <p id="available" role="status"></p>
    <button type="button" class="call-retry" hidden>Спробувати ще раз</button>
    <form id="leadForm" method="post" hidden>
      <label>Ім’я<input name="name" autocomplete="given-name" required maxlength="100" placeholder="Ваше ім’я"></label>
      <label>Телефон<input name="phone" type="tel" autocomplete="tel" inputmode="tel" required maxlength="24" placeholder="+380 XX XXX XX XX"></label>
      <details class="call-extra">
        <summary>Додати авто й опис</summary>
        <label>Автомобіль <small>за бажанням</small><input name="car" maxlength="115" placeholder="Марка, модель, рік"></label>
        <label>Що турбує? <small>за бажанням</small><textarea name="msg" rows="2" maxlength="800"></textarea></label>
      </details>
      <button type="submit" class="btn solid">Замовити дзвінок
        <svg aria-hidden="true" class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
      </button>
      <p>Надсилаючи заявку, ви просите Apex AutoLab зв’язатися з вами. <a href="contacts.html#privacy" target="_blank" rel="noopener">Як обробляються дані</a></p>
    </form>
    <p id="leadStatus" role="status" tabindex="-1"></p>`;
  const form = fields.querySelector('form');
  const btn = form.querySelector('[type=submit]');
  const info = fields.querySelector('#available');
  const retry = fields.querySelector('.call-retry');
  const status = fields.querySelector('#leadStatus');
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
    retry.hidden = true;
    info.textContent = 'Перевіряємо зв’язок із сервісом…';
    try {
      if (!await send('health',{},8000)) throw new Error();
      info.textContent = '';
      form.hidden = false;
    } catch {
      info.textContent = 'Форма тимчасово недоступна. Спробуйте ще раз або зателефонуйте нам.';
      retry.hidden = false;
    } finally { checking = false; }
  }
  retry.addEventListener('click', checkService);

  if (request) {
    // A cached contacts page may still contain the former inline form.
    request.replaceChildren(request.querySelector('summary'), fields);
    request.hidden = false;
    function showCallback() {
      request.open = true;
      checkService();
    }
    request.addEventListener('toggle', () => { if (request.open) checkService(); });
    document.querySelector('.callbacklink')?.addEventListener('click', showCallback);
    addEventListener('hashchange', () => { if (location.hash === '#callback') showCallback(); });
    if (location.hash === '#callback') showCallback();
  }

  // Leave the regular anchor intact for older browsers and new-tab navigation.
  if (trigger && typeof HTMLDialogElement !== 'undefined' && HTMLDialogElement.prototype.showModal) {
    const dialog = document.createElement('dialog');
    dialog.className = 'call-dialog';
    dialog.setAttribute('aria-labelledby','call-title');
    dialog.innerHTML = `
      <div class="call-panel">
        <button class="call-close" type="button" aria-label="Закрити" autofocus>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
        </button>
        <div class="call-main">
          <h2 id="call-title">Замовити дзвінок<span>.</span></h2>
          <p class="call-intro">Залиште номер, і майстер зателефонує вам.</p>
        </div>
        <div class="call-options">
          <a class="call-direct" href="tel:+380638010111">+38 (063) 801-01-11</a>
        </div>
      </div>`;
    const main = dialog.querySelector('.call-main');
    const bot = document.querySelector('.foot .service-bot');
    if (bot) dialog.querySelector('.call-options').prepend(bot.cloneNode(true));
    document.body.append(dialog);
    trigger.setAttribute('aria-haspopup','dialog');
    trigger.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      main.append(fields);
      dialog.showModal();
      dialog.scrollTop = 0;
      checkService();
    });
    dialog.querySelector('.call-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      request?.append(fields);
      trigger.focus({preventScroll:true});
    });
  } else if (request) {
    trigger?.addEventListener('click', () => { request.open = true; checkService(); });
  }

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
    const inputs = [...form.querySelectorAll('input, textarea')];
    inputs.forEach(f=>f.readOnly=true);
    try {
      const ok = await send('lead',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({...values,phone:stripped,name:values.name.trim(),webVisitor:window.apexVisitor?.() || undefined})},20000);
      if (!ok) throw new Error();
      done=true;
      document.querySelector('.call-intro')?.setAttribute('hidden','');
      form.hidden=true;
      form.reset();
      status.textContent='Запит на дзвінок прийнято. Майстер зателефонує, щоб узгодити час візиту.';
    } catch {
      status.textContent='Підтвердження не надійшло. Щоб уникнути повторної заявки, уточніть її статус телефоном.';
      inputs.forEach(f=>f.readOnly=false);
      btn.disabled=false;
    }
    if (status.getClientRects().length) status.focus();
  });
})();
