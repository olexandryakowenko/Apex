/* Decorative, local-only artwork. Mounts independently in the site and editor. */
(() => {
  'use strict';

  const active = new WeakMap();
  const repeat = (n, paint) => Array.from({ length: n }, (_, i) => paint(i)).join('');
  const css = `
    :host {
      display:block; position:absolute; inset:0; overflow:hidden; z-index:1;
      pointer-events:none !important; user-select:none; contain:strict; isolation:isolate;
      --edge:min(36%,145px); --art:min(143px,35cqw,84cqh);
      --dust:#ffbf75;
      container-type:size;
    }
    :host([data-live]) {
      position:fixed; top:81px; z-index:1;
      --edge:max(calc(var(--g,5vw) - 3px), calc((100% - 1280px)/2 - 3px));
      --art:min(205px,calc(2.5 * var(--edge)));
    }
    /* On the opening hero only, the outer ornaments can extend over the photograph. */
    :host([data-hero]) .right { width:min(39%,530px); --art:clamp(140px,16vw,235px) }
    :host([data-hero]) .right .field { height:min(93%,400px) }
    :host([data-hero]) .left .art { overflow:visible }
    :host([data-apex-season="summer"]) { --dust:#ffdd86 }
    :host([data-apex-season="snow"]) { --dust:#e6f5ff }
    /* One snowfall covers the viewport, including the sticky header and action bar. */
    :host([data-live][data-apex-season="snow"]) { inset:0; z-index:6 }
    .snowfall { position:absolute; inset:0; overflow:hidden }
    .snowfall .fall { transform:rotate(var(--tilt)) }
    .snowfall .soft { background:radial-gradient(circle,#fff,#d3edff40 48%,transparent 72%); box-shadow:none }
    @media (prefers-reduced-motion:reduce) { .snowfall { opacity:.65 } }
    * { pointer-events:none !important; box-sizing:border-box }
    .edge { position:absolute; top:0; left:0; height:100%; width:var(--edge) }
    .right { left:auto; right:0; transform:scaleX(-1) }
    .field, .art { position:absolute; inset:0; overflow:hidden }
    .field { container-type:size }
    .art > svg { display:block; width:var(--art); height:auto }
    .haze {
      position:absolute; inset:0; opacity:.12;
      background:radial-gradient(ellipse 95% 64% at top left,var(--dust),transparent 92%);
    }
    .fall, .spark {
      position:absolute; left:var(--x); top:var(--y); width:var(--d); height:var(--d);
      color:var(--dust); opacity:var(--alpha);
    }
    i { border-radius:50%; background:currentColor; box-shadow:0 0 5px currentColor }
    .spark { box-shadow:0 0 5px currentColor,0 0 12px currentColor }
    .lamp { transform-origin:0 0 }
    .sun { transform-origin:0 0 }
    .vine { transform-origin:10px 4px }
    @media (prefers-reduced-motion:no-preference) {
      .fall {
        top:0;
        animation:fall var(--period) linear infinite, drift var(--sway) ease-in-out infinite alternate;
        animation-delay:calc(var(--period) * var(--phase));
      }
      .spark { animation:float var(--period) ease-in-out infinite alternate; animation-delay:calc(var(--period) * var(--phase)) }
      .lamp { animation:swing 5.8s ease-in-out infinite alternate }
      .small { animation-duration:4.3s; animation-delay:-2.6s }
      .right .lamp { animation-delay:-3.2s }
      .glow { animation:breathe 3.4s ease-in-out infinite alternate }
      .right .glow, .small .glow { animation-delay:-2.2s }
      .sun { animation:spin 90s linear infinite }
      .vine { animation:sway 6s ease-in-out infinite alternate }
      .right .vine { animation-delay:-4s }
    }
    @keyframes fall {
      from { transform:translateY(-28px) rotate(var(--tilt)) }
      to   { transform:translateY(101cqh) rotate(calc(var(--tilt) + var(--spin))) }
    }
    @keyframes drift { from { translate:calc(-1 * var(--wind)) 0 } to { translate:var(--wind) 0 } }
    @keyframes float {
      from { opacity:.03; transform:translate(-2px,7px) }
      to { opacity:var(--alpha); transform:translate(3px,-10px) }
    }
    @keyframes swing { from { transform:rotate(-2.7deg) } to { transform:rotate(2.4deg) } }
    @keyframes sway { from { transform:rotate(-1.4deg) } to { transform:rotate(1.8deg) } }
    @keyframes breathe { from { opacity:.6 } to { opacity:1 } }
    @keyframes spin { to { transform:rotate(360deg) } }
    @media (max-width:960px) {
      :host([data-live]) { top:69px }
      .snowfall .fall:nth-child(n+73) { display:none }
    }
    @media (max-width:680px) {
      :host([data-live]) { top:63px; bottom:calc(69px + env(safe-area-inset-bottom)) }
      :host([data-live]) .field :nth-child(n+14) { display:none }
      .snowfall .fall:nth-child(n+47) { display:none }
      .snowfall .fall { max-width:19px; max-height:19px }
      :host([data-hero]) .edge { width:32%; --art:min(32vw,125px) }
      :host([data-hero]) .edge .field { height:min(90%,48vw,265px) }
      :host([data-booking]) { visibility:hidden }
    }
    @media print, (forced-colors:active) { :host { display:none !important } }
  `;

  // Templates contain only local paths and numeric constants, never editor input.
  const gradients = `
    <svg width="0" height="0" style="position:absolute"><defs>
      <radialGradient id="halo">
        <stop stop-color="#ffbb49" stop-opacity=".78"/><stop offset=".38" stop-color="#ff932c" stop-opacity=".26"/>
        <stop offset="1" stop-color="#ff6916" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="squash" cx=".5" cy=".36" r=".69">
        <stop stop-color="#ffb22e"/><stop offset=".6" stop-color="#ec5b14"/><stop offset="1" stop-color="#8f2012"/>
      </radialGradient>
      <linearGradient id="leaf" x2="0" y2="1">
        <stop stop-color="#a6df92"/><stop offset=".5" stop-color="#4da586"/><stop offset="1" stop-color="#247769"/>
      </linearGradient>
      <linearGradient id="day" x2="0" y2="1">
        <stop stop-color="#fff4a9"/><stop offset=".48" stop-color="#ffca55"/><stop offset="1" stop-color="#ff7a34"/>
      </linearGradient>
      <path id="twig" d="M0 0V-10M-3-8L0-5 3-8M-2-3L0-1 2-3"/>
      <g id="flake" stroke="#e4f6ff" stroke-width="1.35" stroke-linecap="round" fill="none">
        ${repeat(6,i => `<use href="#twig" transform="rotate(${i*60})"/>`)}
      </g>
    </defs></svg>`;

  function sparks(side, live) {
    return repeat(live ? 9 : 5, i => {
      const n = i + side * 19;
      const size = 1.4 + (n * 17 % 9) * .31;
      const x = 4 + Math.round(((n+1) * .75487767 % 1) * 82);
      const y = 2 + Math.round(((n+1) * .56984029 % 1) * 92);
      const style = `--x:${x}%;--y:${y}%;--phase:-${y/100};` +
        `--period:${2.5 + .41*(n*7%11)}s;--d:${size}px;--alpha:${.32 + .065*(n*3%8)}`;
      return `<i class="spark" style="${style}"></i>`;
    });
  }

  function snow(live) {
    // The first 46 positions also fill the screen on phones. Negative delays
    // scatter the flakes immediately, without a timer or a JavaScript frame loop.
    return repeat(live ? 108 : 26, i => {
      const n = i + 1;
      const star = n % 5 === 1;
      const soft = !star && n % 7 === 0;
      const near = star && n % 4 === 1;
      const d = star ? (near ? 24 : 12 + (n*3 % 7)) : soft ? 8 + n % 5 : 1.8 + (n*7 % 11) * .26;
      const x = 1 + (n * .75487767 % 1) * 96;
      const y = 2 + ((n * .56984029 + (n*n % 11) * .009) % 1) * 95;
      const duration = (live ? 1 : .34) * ((near || soft ? 9 : 13) + (n*13 % 17) * .47);
      const wind = (live ? 10 + n % 18 : 7) * (n % 2 ? 1 : -1);
      const alpha = (star ? .63 : soft ? .43 : .34) + (n*9 % 13) * (star ? .019 : .034);
      const style = `--x:${x.toFixed(2)}%;--y:${y.toFixed(2)}%;--phase:-${(y/100).toFixed(4)};` +
        `--period:${duration.toFixed(2)}s;--d:${live ? d : d*.8}px;--alpha:${alpha.toFixed(2)};` +
        `--wind:${wind}px;--sway:${3 + n%6*.5}s;--tilt:${n*11%60}deg;--spin:${wind*12}deg`;
      return star
        ? `<svg class="fall" viewBox="-12 -12 24 24" style="${style}"><use href="#flake"/></svg>`
        : `<i class="fall${soft ? ' soft' : ''}" style="${style}"></i>`;
    });
  }

  function lantern(x, length, scale) {
    return `<g transform="translate(${x} 0)"><g class="lamp ${scale < 1 ? 'small' : ''}">
      <path d="M0 0V${length}" stroke="#ffba67" stroke-opacity=".62" stroke-width="1.2"/>
      <g transform="translate(0 ${length}) scale(${scale})">
        <circle class="glow" r="48" fill="url(#halo)"/>
        <path d="M-3-13Q1-18-3-23L2-24Q6-18 3-13" fill="#98794a" stroke="#f1a355"/>
        <path d="M0-14C-28-23-31 17-11 17Q0 21 11 17C31 17 28-23 0-14Z" fill="url(#squash)" stroke="#ff872c" stroke-width="1.5"/>
        <path d="M-5-14C-19-10-18 14-7 17M5-14C19-10 18 14 7 17" fill="none" stroke="#a63810" opacity=".52" stroke-width="2"/>
        <path d="M-15-8L-4-3Q-12 5-15-8ZM15-8L4-3Q12 5 15-8ZM0-2L-3 3H3ZM-16 3L-10 6V9H-7V7Q0 9 8 7V9H11V6L16 3Q11 14 2 14V11H-2V14Q-12 13-16 3Z"
              fill="#fff7a1" stroke="#8d2c10" stroke-width="1.4" stroke-linejoin="round"/>
        <path d="M-18-6Q-16-12-9-12" stroke="#ffca58" stroke-width="1.7" fill="none" stroke-linecap="round"/>
      </g></g></g>`;
  }

  function halloween(side) {
    return `<g fill="none" stroke="#d6c9fc" opacity=".52" stroke-width="1.15" stroke-linecap="round">
      <path d="M-1-2L144 21M-1-2L113 56M-1-2L81 95M-1-2L32 120M-1-2L8 154"/>
      <path d="M30-1Q27 2 28 4Q24 7 23 10Q17 13 15 17Q10 16 5 22Q4 19-1 21
               M57 0Q50 4 51 6Q45 12 45 21Q33 24 30 35Q17 32 11 42Q4 38-1 42
               M90-1Q79 3 80 11Q67 17 68 33Q50 37 46 54Q30 50 17 66Q7 62 3 75
               M126-2Q111 6 111 16Q93 26 95 47Q72 51 63 74Q42 66 24 92Q10 91 6 110"/>
    </g>
    <g fill="#fff1d6"><circle cx="67" cy="33" r="2"/><circle cx="17" cy="66" r="1.7"/><circle cx="110" cy="16" r="1.6"/></g>
    ${lantern(31,side ? 135 : 114,1)}
    ${lantern(101,side ? 68 : 80,.72)}`;
  }

  function summer(side) {
    const leaves = [[7,7,-37,.82],[22,9,-59,.94],[38,9,-62,.72],[15,21,-25,.94],[16,41,-22,.76],[9,63,-9,.62]];
    const foliage = leaves.map(([x,y,angle,s]) => `
      <g transform="translate(${x} ${y}) rotate(${angle}) scale(${s})">
        <path d="M0 0Q23 16 2 51Q-15 30 0 0" fill="url(#leaf)"/>
        <path d="M0 1Q-2 25 2 51L5 24Z" fill="#154b46" opacity=".56"/>
        <path d="M0 2Q4 18 2 45" fill="none" stroke="#b4ed9e" opacity=".72"/>
      </g>`).join('');
    const rays = repeat(16,i => `<path transform="rotate(${i*22.5})" d="M0-19V-${i%2 ? 24 : 29}"/>`);
    const lights = [[10,86],[27,82],[48,73],[67,62],[85,46],[99,29],[110,8]].map(([x,y],i) => `
      <g transform="translate(${x} ${y})"><path d="M0 0v6" stroke="#ffd889"/>
        <g class="glow" style="animation-delay:-${i*.93}s">
          <circle cy="8" r="16" fill="url(#halo)"/>
          <ellipse cy="8" rx="3.2" ry="4" fill="#ffe59c"/>
        </g></g>`).join('');
    return `<g class="vine"><path d="M0 89Q76 78 115-2" fill="none" stroke="#ecc976" stroke-width="1.2"/>
      ${lights}${foliage}</g>
      ${side ? `<g transform="translate(35 145)">
        <circle class="glow" r="55" fill="url(#halo)"/>
        <g class="sun" stroke="#ffce6a" stroke-width="2.7" stroke-linecap="round">${rays}</g>
        <circle r="15" fill="url(#day)" stroke="#ffe58a"/>
      </g>` : ''}`;
  }

  function mount(container, season) {
    if (!container || container.nodeType !== 1) return;
    active.get(container)?.();
    if (!['snow','halloween','summer'].includes(season)) return;

    const live = container === document.body;
    const host = document.createElement('div');
    host.dataset.apexSeason = season;
    host.toggleAttribute('data-live', live);
    host.setAttribute('aria-hidden','true');
    host.inert = true;
    const shadow = host.attachShadow({ mode: 'open' });
    const artwork = season === 'snow' ? `<div class="snowfall">${snow(live)}</div>` : repeat(2, side => {
      const art = season === 'halloween' ? halloween(side) : summer(side);
      return `<div class="edge ${side ? 'right' : 'left'}">
        <div class="field"><div class="haze"></div>${sparks(side, live)}</div>
        <div class="art"><svg viewBox="0 0 164 204">${art}</svg></div>
      </div>`;
    });
    shadow.innerHTML = '<style>' + css + '</style>' + gradients + artwork;
    if (live && season === 'snow') {
      // Native modal dialogs already sit above the snow. Keep the footer QR
      // legible too. This light-DOM rule is removed along with the effect.
      const protect = document.createElement('style');
      protect.textContent = '.foot .service-bot img { position:relative; z-index:7 }';
      host.append(protect);
    }
    container.append(host);

    const atTop = () => host.toggleAttribute('data-hero', window.scrollY <= 4);
    if (live && season !== 'snow' && container.querySelector('main .hero')) {
      atTop();
      window.addEventListener('scroll', atTop, { passive: true });
    }
    // The narrow booking frame can run all the way to the edge of the viewport.
    let observer;
    const frame = live && season !== 'snow' && container.querySelector('#booking iframe');
    if (frame && 'IntersectionObserver' in window) {
      observer = new IntersectionObserver(([entry]) => host.toggleAttribute('data-booking', entry.isIntersecting));
      observer.observe(frame);
    }
    active.set(container, () => {
      observer?.disconnect();
      window.removeEventListener('scroll', atTop);
      host.remove();
      active.delete(container);
    });
  }

  window.ApexSeason = { mount };
})();
