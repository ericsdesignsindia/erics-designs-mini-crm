// Fernly look: theme switch, accent colour and Settings > Appearance (2026-12-09).
// Saved per device in localStorage. "Classic look" turns the whole layer off.
// CRM globals (view, draft, toast, toggleTheme) are used bare.
(function () {
  'use strict';
  if (window.__fernlyThemeInstalled) return;
  window.__fernlyThemeInstalled = true;

  const KEY_LOOK = 'crm-look';          // 'fernly' | 'classic'
  const KEY_ACCENT = 'crm-accent';
  const KEY_INIT = 'crm-fernly-init';
  const ACCENTS = [
    { id: 'forest', label: 'Forest', hex: '#1d7347' },
    { id: 'ocean', label: 'Ocean', hex: '#1f4fa8' },
    { id: 'teal', label: 'Teal', hex: '#0f766e' },
    { id: 'ember', label: 'Ember', hex: '#b1491d' }
  ];
  const store = {
    get: (k, d) => { try { return localStorage.getItem(k) || d; } catch (_) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} }
  };
  const isOn = () => store.get(KEY_LOOK, 'fernly') !== 'classic';
  const accentHex = () => (ACCENTS.find(a => a.id === store.get(KEY_ACCENT, 'forest')) || ACCENTS[0]).hex;
  const theme = () => (document.body.dataset.theme === 'dark' ? 'dark' : 'light');

  function setTheme(next) {
    if (next !== theme() && typeof toggleTheme === 'function') toggleTheme();
    else { document.body.dataset.theme = next; store.set('erics-designs-theme', next); }
    syncMeta();
  }

  function syncMeta() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && isOn()) meta.content = theme() === 'dark' ? '#0a0e0b' : '#e9ebe9';
  }

  function apply() {
    const body = document.body;
    if (!body) return;
    body.classList.toggle('fy-on', isOn());
    body.style.setProperty('--fy-a', accentHex());
    // Fernly opens light the first time it is switched on; the owner's later choice stands.
    if (isOn() && !store.get(KEY_INIT, '')) { store.set(KEY_INIT, '1'); setTheme('light'); }
    syncMeta();
  }

  // Sliding accent bar beside the active sidebar item.
  let lastY = null;
  function placeRail() {
    const navEl = document.getElementById('nav');
    if (!navEl) return;
    let rail = navEl.querySelector(':scope > .fy-rail');
    const active = navEl.querySelector(':scope > button.active');
    if (!isOn() || !active) { if (rail) rail.style.opacity = '0'; return; }
    if (!rail) {
      // The menu is rebuilt on every render: reuse one bar and start it where it was, so it slides.
      rail = window.__fyRail || document.createElement('span');
      window.__fyRail = rail;
      rail.className = 'fy-rail';
      rail.setAttribute('aria-hidden', 'true');
      navEl.prepend(rail);
      if (lastY !== null) { rail.style.transition = 'none'; rail.style.transform = `translateY(${lastY}px)`; void rail.offsetWidth; rail.style.transition = ''; }
    }
    const y = active.offsetTop + (active.offsetHeight - 36) / 2;
    rail.style.transform = `translateY(${y}px)`;
    rail.style.opacity = '1';
    lastY = y;
  }

  // Stagger the cards of each page in.
  function animateIn() {
    if (!isOn()) return;
    const app = document.getElementById('app');
    if (!app || app.dataset.fyView === String(view)) return;
    app.dataset.fyView = String(view);
    const cards = app.querySelectorAll(':scope > *, .fy-grid > *, .fy-side > *');
    cards.forEach((el, i) => { if (i < 24) { el.classList.add('fy-in'); el.style.setProperty('--i', i); } });
  }

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function radio(group, opts, value) {
    return `<div class="fy-radios" role="radiogroup" aria-label="${esc(group)}">${opts.map(o => {
      const on = o.id === value;
      return `<button type="button" role="radio" aria-checked="${on}" class="fy-radio ${on ? 'on' : ''}" onclick="crmAppearance.pick('${esc(group)}','${esc(o.id)}')">${o.hex ? `<span class="fy-swatch" style="background:${o.hex}">${on ? '✓' : ''}</span>` : ''}${esc(o.label)}</button>`;
    }).join('')}</div>`;
  }

  function appearanceHtml() {
    const look = isOn() ? 'fernly' : 'classic';
    return `<section class="panel fy-appearance" id="fyAppearance"><h2>Appearance</h2><p class="sub">Saved on this device. The theme and accent re-tint the whole CRM.</p>
      <div class="fy-appearance-row"><b>Design</b>${radio('Design', [{ id: 'fernly', label: 'Fernly' }, { id: 'classic', label: 'Classic look' }], look)}</div>
      <div class="fy-appearance-row"><b>Theme</b>${radio('Theme', [{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }], theme())}</div>
      ${isOn() ? `<div class="fy-appearance-row"><b>Accent</b>${radio('Accent', ACCENTS, store.get(KEY_ACCENT, 'forest'))}</div>` : ''}
    </section>`;
  }

  function pick(group, id) {
    if (group === 'Design') store.set(KEY_LOOK, id);
    if (group === 'Theme') setTheme(id);
    if (group === 'Accent') store.set(KEY_ACCENT, id);
    apply();
    const panel = document.getElementById('fyAppearance');
    if (panel && view === 'Settings') {
      // Settings has unsaved fields: redraw only this panel, never the page.
      panel.outerHTML = appearanceHtml();
      phoneTabs();
      placeRail();
      const app = document.getElementById('app');
      if (group === 'Design' && app) delete app.dataset.fyView;
    } else if (typeof render === 'function') render();
    if (typeof toast === 'function') toast(group === 'Accent' ? `Accent set to ${(ACCENTS.find(a => a.id === id) || {}).label}` : group === 'Design' ? (id === 'classic' ? 'Classic look on' : 'Fernly look on') : `${id === 'dark' ? 'Dark' : 'Light'} theme on`);
  }

  // Phone tab bar from the plan: Overview, Pipeline, Documents, Calendar, More.
  const PHONE_TABS = ['Overview', 'Pipeline', 'Documents', 'Calendar'];
  function phoneTabs() {
    const bar = document.getElementById('mobileNav');
    if (!bar) return;
    if (!isOn()) { if (bar.dataset.fy) { delete bar.dataset.fy; if (typeof render === 'function') render(); } return; }
    const icon = name => (typeof navIcon === 'function' ? navIcon(name) : '');
    bar.dataset.fy = '1';
    bar.innerHTML = PHONE_TABS.map(v => `<button aria-label="${v}" class="${view === v ? 'active' : ''}" onclick="nav('${v}')"><span>${icon(v)}</span>${v}</button>`).join('')
      + `<button aria-label="More workspaces" class="${PHONE_TABS.includes(view) ? '' : 'active'}" onclick="showMobileSections()"><span>${icon('More')}</span>More</button>`;
  }

  function afterRender() {
    try {
      apply();
      if (view === 'Settings' && !draft) {
        const app = document.getElementById('app');
        const existing = document.getElementById('fyAppearance');
        if (existing) existing.outerHTML = appearanceHtml();
        else if (app) {
          const head = app.querySelector(':scope > header, :scope > .page-header, :scope > .pagehead');
          if (head) head.insertAdjacentHTML('afterend', appearanceHtml()); else app.insertAdjacentHTML('afterbegin', appearanceHtml());
        }
      }
      if (isOn()) phoneTabs();
      placeRail();
      animateIn();
    } catch (error) { console.error('Fernly theme error', error); }
  }

  // Clients left the phone tab bar, so keep it one tap away in More.
  if (typeof window.showMobileSections === 'function') {
    const previousSections = window.showMobileSections;
    window.showMobileSections = function () {
      const out = previousSections.apply(this, arguments);
      try {
        const list = document.querySelector('#mobileSections .mobile-section-list');
        if (isOn() && list && ![...list.querySelectorAll('button')].some(btn => /Clients/.test(btn.textContent))) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.innerHTML = (typeof navIcon === 'function' ? `<span>${navIcon('Clients')}</span>` : '') + 'Clients';
          btn.onclick = () => { const d = document.getElementById('mobileSections'); if (d && d.close) d.close(); nav('Clients'); };
          list.prepend(btn);
        }
      } catch (_) {}
      return out;
    };
  }

  window.crmAppearance = { pick, apply, isOn, accentHex, ACCENTS };
  apply();
  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () { const out = previous.apply(this, arguments); afterRender(); return out; };
  }
  window.addEventListener('resize', () => requestAnimationFrame(placeRail));
  // The header theme button keeps working; keep the meta colour in step with it.
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[onclick*="toggleTheme"]')) setTimeout(syncMeta, 0); }, true);
  if (document.readyState !== 'loading') afterRender(); else document.addEventListener('DOMContentLoaded', afterRender);
})();
