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

  // The top bar uses text symbols; swap them for line icons that match the rest of the design.
  const ICONS = {
    '◌': '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    '☼': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    '☾': '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    '✓': '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    '↻': '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'
  };
  const APP_RELOAD = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="M15.5 14a3.5 3.5 0 1 1-1-2.5"/><path d="M15 10.5v2h-2"/>';
  function topIcons() {
    document.querySelectorAll('.command-actions button.command-icon').forEach(btn => {
      if (btn.querySelector('.fy-icon')) return;
      const text = [...btn.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
      // The Windows app's "Refresh CRM" reloads the whole window; keep it apart from the data sync arrow.
      const icon = btn.id === 'windows-app-refresh' ? APP_RELOAD : ICONS[text];
      if (!icon) return;
      [...btn.childNodes].forEach(n => { if (n.nodeType === 3) n.remove(); });
      btn.insertAdjacentHTML('afterbegin', `<svg class="fy-icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`);
      if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', text === '◌' ? 'Notifications' : text === '✓' ? 'Today' : 'Switch theme');
    });
  }

  // Sections added by later modules still carry a text symbol; give them line icons like the rest.
  const NAV_SVG = {
    'Jarvis': '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7Z"/>',
    'Marketing': '<path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1Z"/><path d="M16 9a3 3 0 0 1 0 6M19 6a7 7 0 0 1 0 12"/>',
    'Contracts': '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    'Client portal': '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3M9 11l2 2 4-4"/>',
    'Outsourced': '<path d="M7 17L17 7M9 7h8v8"/><path d="M4 12v7a1 1 0 0 0 1 1h7"/>',
    'Ledger': '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4Z"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    'Retainers': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4"/>',
    'Subscriptions': '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5M12 8v4l3 2"/>',
    'Vendors': '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/><path d="M5 13v7h14v-7M10 20v-4h4v4"/>',
    'Commissions': '<path d="M6 4h12M6 9h12"/><path d="M9 4c3.5 0 5.5 2 5.5 5S12.5 14 9 14H7l8 7"/>'
  };
  function navIcons() {
    document.querySelectorAll('#nav > button[title] > .nav-icon').forEach(span => {
      const icon = NAV_SVG[span.parentElement.title];
      if (!icon || span.querySelector('svg')) return;
      span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    });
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
      if (isOn()) { phoneTabs(); topIcons(); navIcons(); }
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
