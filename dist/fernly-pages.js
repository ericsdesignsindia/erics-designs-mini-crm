// Fernly pages (2026-12-09): gives every workspace page the same build as the
// Fernly Overview. Styling lives in fernly-ui.css; this file only adds what CSS
// cannot: the animated page title when a page is opened, the hero stat, arrows
// on clickable stats and initials avatars. It never changes CRM data, and each
// pass is safe to repeat (the CRM redraws pages every 30 seconds).
(function () {
  'use strict';
  if (window.__fernlyPagesInstalled) return;
  window.__fernlyPagesInstalled = true;

  const isOn = () => !window.crmAppearance || window.crmAppearance.isOn();
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = name => (String(name || '?').charCodeAt(0) * 37 + String(name || '?').length * 11) % 360;
  const initials = name => String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?';
  const avatar = name => `<span class="fy-avatar fy-avatar-sm" aria-hidden="true" style="--h:${hue(name)}">${esc(initials(name))}</span>`;
  const ARROW = '<span class="fy-arrow fy-arrow-deco" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 17 17 7M8 7h9v9"/></svg></span>';
  // Tables whose first column is a person or company get initials.
  const AVATAR_VIEWS = new Set(['Clients', 'Ledger', 'HR', 'Retainers']);

  function header(app, entering) {
    const head = app.querySelector(':scope > header');
    if (!head) return;
    head.classList.add('fy-page-head');
    const h1 = head.querySelector('h1');
    if (!h1 || h1.dataset.fyTitle) return;
    const title = h1.textContent.trim().replace(/\.$/, '');
    h1.dataset.fyTitle = '1';
    if (!entering || h1.children.length) { if (!h1.children.length) h1.textContent = title; return; }
    h1.classList.add('fy-rise');
    h1.setAttribute('aria-label', title);
    // One clipped box per word, so a long title wraps between words, never inside one.
    let i = 0;
    h1.innerHTML = title.split(/\s+/).map(word => `<span aria-hidden="true">${[...word].map(c => `<span style="--c:${i++}">${esc(c)}</span>`).join('')}</span>`).join(' ');
  }

  function stats(app) {
    app.querySelectorAll('.stats').forEach(row => {
      const first = row.querySelector(':scope > .stat');
      if (first) first.classList.add('fy-stat-hero');
      row.querySelectorAll(':scope > .stat').forEach(stat => {
        const clickable = stat.tagName === 'BUTTON' || stat.hasAttribute('onclick');
        if (clickable && !stat.querySelector('.fy-arrow-deco')) stat.insertAdjacentHTML('beforeend', ARROW);
      });
    });
  }

  function avatars(app) {
    if (AVATAR_VIEWS.has(view)) {
      app.querySelectorAll('table tbody tr').forEach(tr => {
        const cell = tr.cells && tr.cells[0];
        if (!cell || cell.colSpan > 1 || cell.classList.contains('fy-av')) return;
        const name = (cell.querySelector('b, strong, a') || cell).textContent.trim();
        if (!name || /^[\d₹.,\s-]+$/.test(name)) return;
        cell.classList.add('fy-av');
        cell.insertAdjacentHTML('afterbegin', avatar(name));
      });
    }
    app.querySelectorAll('.taskrow').forEach(row => {
      if (row.querySelector(':scope > .fy-avatar')) return;
      const line = row.querySelector('p');
      const who = line ? line.textContent.split('·')[0].trim() : row.textContent.trim();
      row.insertAdjacentHTML('afterbegin', avatar(who));
    });
    app.querySelectorAll('.client-initials').forEach(el => {
      if (!el.style.getPropertyValue('--h')) el.style.setProperty('--h', hue(el.textContent.trim()));
    });
  }

  function decorate() {
    if (!isOn() || typeof view === 'undefined' || view === 'Overview') return;
    const app = document.getElementById('app');
    if (!app) return;
    // Checked before fernly-theme.js marks the page as seen, so this is true only when the page was just opened.
    const entering = app.dataset.fyPage !== String(view);
    app.dataset.fyPage = String(view);
    app.classList.add('fy-page');
    header(app, entering);
    stats(app);
    avatars(app);
  }

  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () {
      const out = previous.apply(this, arguments);
      try { decorate(); } catch (error) { console.error('Fernly pages error', error); }
      return out;
    };
  }
  window.crmFernlyPages = { decorate, initials, hue };

  // Earlier scripts already drew the page while loading, before the Fernly files arrived.
  // Draw it once more now, so the old layout never shows while the data is still loading.
  const app = document.getElementById('app');
  if (app && app.childElementCount && typeof window.render === 'function') {
    try { window.render(); } catch (error) { console.error('Fernly first draw error', error); }
  }
})();
