// Public contact details only. No credentials, booking or map providers come from settings.
(() => {
  'use strict';
  const defaults = {
    phones: ['+380638010111'], email: '', locality: 'Святопетрівське',
    street: 'вул. В’ячеслава Чорновола, 35', lat: 50.369830, lng: 30.320310
  };
  const original = new WeakMap();
  function initial(node, value) {
    if (!original.has(node)) original.set(node, value);
    return original.get(node);
  }
  const all = selector => document.querySelectorAll(selector);
  const pretty = number => number.replace(/^\+38(0\d{2})(\d{3})(\d{2})(\d{2})$/, '+38 ($1) $2-$3-$4');
  function phone(input) {
    if (typeof input !== 'string') return '';
    const number = input.replace(/[ ()-]/g, '');
    const parts = /^(?:\+?38)?(0\d{9})$/.exec(number);
    return parts ? '+38' + parts[1] : '';
  }
  function email(input) {
    const value = typeof input === 'string' ? input.trim() : '';
    // A single mailbox, without URI parameters or extra recipients.
    if (value.length > 254 || value.includes('..')) return '';
    return /^[a-z0-9_+-][a-z0-9_.+-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(value)
      && !value.includes('.@') ? value : '';
  }
  function addressPart(value, fallback) {
    if (typeof value !== 'string' || !value.trim() || value.length > 200 ||
        /[<>\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)) return fallback;
    return value.trim();
  }
  function coordinate(value, max) {
    if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
    return Number.isFinite(value) && Math.abs(value) <= max ? value.toFixed(6) : null;
  }
  function normalize(input) {
    const data = input || {};
    const phones = Array.isArray(data.phones) ?
      [...new Set(data.phones.map(phone).filter(Boolean))].slice(0, 3) : [];
    const lat = coordinate(data.lat, 90), lng = coordinate(data.lng, 180);
    return {
      phones: phones.length ? phones : defaults.phones,
      email: email(data.email),
      locality: addressPart(data.locality, defaults.locality),
      street: addressPart(data.street, defaults.street),
      point: lat && lng ? lat + ',' + lng : defaults.lat.toFixed(6) + ',' + defaults.lng.toFixed(6)
    };
  }
  const base = normalize(defaults);
  function replaceText(node, transform) {
    // Retain the surrounding icons, button labels, and any registered listeners.
    for (const child of node.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue;
      const value = transform(initial(child, child.data));
      if (value !== child.data) child.data = value;
    }
  }
  function extraContacts(anchor, items) {
    const next = anchor.nextElementSibling;
    const prev = next?.classList.contains('contact-extras') ? next : null;
    if (!items.length) { prev?.remove(); return; }
    if (prev && [...prev.children].map(a => a.getAttribute('href')).join('|') === items.join('|')) return;
    const group = document.createElement('div');
    group.className = 'contact-extras';
    for (const item of items) {
      const link = document.createElement('a');
      link.href = item;
      link.textContent = item.startsWith('tel:') ? pretty(item.slice(4)) : item.slice(7);
      group.append(link);
    }
    if (prev) prev.replaceWith(group);
    else anchor.after(group);
  }
  function phonesAndEmail(data) {
    const [primary, ...others] = data.phones;
    const extras = others.map(number => 'tel:' + number);
    for (const link of all('a[href^="tel:"]')) {
      if (link.closest('.contact-extras')) continue;
      link.href = 'tel:' + primary;
      replaceText(link, value => value.replace(pretty(base.phones[0]), pretty(primary)));
    }
    for (const link of all('.call-options > .call-direct')) extraContacts(link, extras);
    if (data.email) extras.push('mailto:' + data.email);
    for (const link of all('.foot-place > a[href^="tel:"], #callback .more[href^="tel:"]')) {
      extraContacts(link, extras);
    }
  }
  function locations({locality, street, point}) {
    const changed = locality !== base.locality || street !== base.street;
    const originalTown = locality === base.locality;
    const address = locality + ', ' + street;
    for (const link of all('a[href^="https://www.google.com/maps/dir/"]')) {
      link.href = 'https://www.google.com/maps/dir/?api=1&destination=' + point;
    }
    for (const link of all('a[href^="https://maps.apple.com/"]')) {
      link.href = 'https://maps.apple.com/?daddr=' + point + '&dirflg=d';
    }
    for (const frame of all('[data-map] iframe')) {
      const footer = Boolean(frame.closest('.foot-map'));
      const zoom = footer ? 16 : 15;
      const url = 'https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1s' +
        point + '!6i' + zoom + '!3m1!1suk!5m1!1suk';
      // Reassigning an identical src reloads the frame and resets user interaction.
      if (frame.getAttribute('src') !== url) frame.src = url;
      const title = initial(frame, frame.title);
      frame.title = changed ? 'Google Maps — Apex AutoLab, ' + address : title;
    }
    for (const label of all('[data-address], .foot-place > a[href^="https://www.google.com/maps/dir/"]')) {
      if (label.firstChild?.textContent !== locality + ',' || label.lastChild?.textContent !== street) {
        label.replaceChildren(locality + ',', document.createElement('br'), street);
      }
    }
    for (const button of all('[data-copy]')) {
      button.dataset.copy = (originalTown ? 'Київська обл., с. ' : '') + address;
    }
    for (const note of all('.roadinfo .where + p')) note.hidden = changed || point !== base.point;
    for (const tag of all('.visitinfo > .tag')) tag.textContent = locality;
    for (const link of all('.hero .location')) {
      replaceText(link, text => originalTown ? text : locality);
    }
    for (const intro of all('.visitinfo > p')) {
      replaceText(intro, text => changed ?
        text.replace(' на вул. Чорновола, 35.', () => ' за адресою ' + address + '.') : text);
    }
    for (const paragraph of all('[data-gallery] > p')) {
      replaceText(paragraph, text => originalTown ? text :
        text.replace('У Святопетрівському діагностуємо', () => 'Apex AutoLab (' + locality + ') діагностує')
            .replace(' й ремонтуємо', ' й ремонтує'));
    }
    for (const picture of all('.photo-facade, .photo-sunset')) {
      const previous = picture.dataset.caption;
      const caption = initial(picture, previous);
      picture.dataset.caption = !changed ? caption : picture.classList.contains('photo-facade')
        ? address : 'Майданчик біля воріт сервісу.';
      const current = picture.closest('[data-gallery]')?.querySelector('.viewer [data-caption]');
      if (current && current.textContent === previous) current.textContent = picture.dataset.caption;
    }
  }
  function metadata({locality, street, phones, email, point}) {
    for (const element of all('title, meta[name="description"], meta[property="og:title"], meta[property="og:description"]')) {
      const title = element.tagName === 'TITLE';
      const source = initial(element, title ? element.textContent : element.content);
      let content = source.replace(base.locality + ', ' + base.street, () => locality + ', ' + street)
        .replace(pretty(base.phones[0]), pretty(phones[0]));
      if (locality !== base.locality) content = content.replace(' у Святопетрівському', () => ' · ' + locality);
      if (title) { if (element.textContent !== content) element.textContent = content; }
      else element.content = content;
    }
    for (const tag of all('script[type="application/ld+json"]')) {
      const source = initial(tag, tag.textContent);
      let schema;
      try { schema = JSON.parse(source); } catch { continue; }
      if (schema?.['@type'] !== 'AutoRepair' || !schema.address) continue;
      schema.telephone = phones.length === 1 ? phones[0] : phones;
      if (email) schema.email = email;
      else delete schema.email;
      schema.address.addressLocality = locality;
      schema.address.streetAddress = street;
      if (locality !== base.locality) delete schema.address.addressRegion;
      schema.hasMap = 'https://www.google.com/maps/search/?api=1&query=' + point;
      tag.textContent = JSON.stringify(schema).replace(/</g, '\\u003c');
    }
  }
  window.applyApexContacts = settings => {
    const data = normalize(settings);
    phonesAndEmail(data);
    locations(data);
    metadata(data);
  };
})();
