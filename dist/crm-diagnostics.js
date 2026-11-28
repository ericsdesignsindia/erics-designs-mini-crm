// CRM diagnostics log (2026-11-28).
// Records, on this device only, what happens around "buttons stop working":
// script errors, page freezes, native confirm()/alert() pop-ups, open modal
// dialogs, and clicks that changed nothing. The log survives a page refresh.
// Read it with Ctrl+Shift+D (copies to clipboard), the Settings button, or
// window.crmDiagnostics.dump(). Never records typed values or passwords.
(function (root) {
  'use strict';
  const KEY = 'crm-diagnostics-log';
  const MAX = 300;
  const DEAD_CLICK_MS = 1200;
  const FREEZE_MS = 3000;

  function now() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
  function short(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || 160); }

  function makeLog(storage) {
    function read() { try { return JSON.parse(storage.getItem(KEY) || '[]'); } catch (_) { return []; } }
    function write(list) { try { storage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (_) {} }
    return {
      add(kind, detail, state) {
        const list = read();
        list.push({ t: now(), kind, detail: short(detail, 300), state: state || undefined });
        write(list);
      },
      read,
      clear() { write([]); },
      dump() {
        return read().map(e => `${e.t}  ${e.kind}  ${e.detail}${e.state ? '  [' + e.state + ']' : ''}`).join('\n') || '(empty)';
      }
    };
  }

  function install(win) {
    const doc = win.document;
    let storage;
    try { storage = win.localStorage; storage.getItem(KEY); } catch (_) { return null; }
    const log = makeLog(storage);
    const g = name => { try { return win.eval('typeof ' + name + "!=='undefined'?" + name + ':undefined'); } catch (_) { return undefined; } };

    function state() {
      const parts = [];
      try {
        parts.push('view=' + g('view'));
        if (g('draft')) parts.push('docEditorOpen');
        if (g('recordDraft')) parts.push('recordDraft');
        if (g('erpConflict')) parts.push('syncConflict');
        if (g('erpDirty')) parts.push('unsynced');
        const dialogs = Array.from(doc.querySelectorAll('dialog[open]')).map(d => (d.id || d.className || 'dialog') + (d.matches(':modal') ? '(modal)' : ''));
        if (dialogs.length) parts.push('dialogs=' + dialogs.join(','));
        if (!win.navigator.onLine) parts.push('offline');
        if (doc.hidden) parts.push('hidden');
      } catch (_) {}
      return parts.join(' ');
    }

    log.add('page-load', win.location.pathname + ' ' + short(win.navigator.userAgent, 90));

    win.addEventListener('error', e => log.add('error', `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno || ''}`, state()));
    win.addEventListener('unhandledrejection', e => log.add('promise-error', (e.reason && (e.reason.message || e.reason)) || 'unknown', state()));
    const origError = win.console && win.console.error;
    if (origError) {
      win.console.error = function () {
        try { log.add('console-error', Array.from(arguments).map(a => (a && a.message) || a).join(' ')); } catch (_) {}
        return origError.apply(this, arguments);
      };
    }

    ['confirm', 'alert'].forEach(name => {
      const orig = win[name];
      if (typeof orig !== 'function') return;
      win[name] = function (message) {
        const started = Date.now();
        log.add(name + '-open', message, state());
        const result = orig.apply(win, arguments);
        log.add(name + '-closed', `after ${Math.round((Date.now() - started) / 1000)}s` + (name === 'confirm' ? ` answer=${result ? 'OK' : 'Cancel'}` : ''));
        return result;
      };
    });

    let netCount = 0;
    if (typeof win.fetch === 'function') {
      const origFetch = win.fetch;
      win.fetch = function (input) {
        netCount += 1;
        const url = short(typeof input === 'string' ? input : (input && input.url), 80).replace(/\?.*$/, '');
        return origFetch.apply(this, arguments).then(res => {
          if (res && res.status >= 400 && /\/api\//.test(url)) log.add('api-failed', `${res.status} ${url}`, state());
          return res;
        }, err => { if (/\/api\//.test(url)) log.add('api-unreachable', `${url} ${short(err && err.message, 80)}`, state()); throw err; });
      };
    }

    let mutations = 0;
    function observe() {
      if (!win.MutationObserver || !doc.body) return;
      // Content changes only: press animations rewrite style on every click and would hide dead clicks.
      new win.MutationObserver(records => { mutations += records.length; }).observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open', 'hidden', 'disabled', 'aria-expanded', 'aria-selected', 'aria-busy'] });
    }
    if (doc.body) observe(); else doc.addEventListener('DOMContentLoaded', observe, { once: true });

    function label(el) {
      const text = short(el.getAttribute('aria-label') || el.title || el.textContent, 60);
      const handler = short(el.getAttribute('onclick'), 60);
      return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${text}"${handler ? ' onclick=' + handler : ''}`;
    }

    doc.addEventListener('click', e => { try { trackClick(e); } catch (_) {} }, true);
    function trackClick(e) {
      const el = e.target && e.target.closest && e.target.closest('button, a, [onclick], [role="button"], summary, label');
      if (!el) return;
      const what = label(el);
      if (el.disabled) { log.add('click-on-disabled', what, state()); return; }
      const modal = doc.querySelector('dialog:modal');
      if (modal && !modal.contains(el)) log.add('click-behind-modal', `${what} behind ${modal.id || modal.className}`, state());
      const atPoint = typeof e.clientX === 'number' && doc.elementFromPoint ? doc.elementFromPoint(e.clientX, e.clientY) : null;
      if (atPoint && atPoint !== el && !el.contains(atPoint) && !atPoint.contains(el) && e.isTrusted) log.add('click-covered', `${what} covered by ${atPoint.tagName.toLowerCase()}${atPoint.id ? '#' + atPoint.id : ''}.${short(atPoint.className, 40)}`, state());
      const m0 = mutations, n0 = netCount, href = win.location.href;
      win.setTimeout(() => {
        if (mutations === m0 && netCount === n0 && win.location.href === href) log.add('dead-click', what, state());
      }, DEAD_CLICK_MS);
    }

    let last = Date.now();
    win.setInterval(() => {
      const gap = Date.now() - last;
      if (gap > FREEZE_MS && !doc.hidden) log.add('page-froze', `${Math.round(gap / 1000)}s without responding`, state());
      last = Date.now();
    }, 1000);
    doc.addEventListener('visibilitychange', () => { last = Date.now(); });

    async function copy() {
      const text = log.dump();
      try { await win.navigator.clipboard.writeText(text); if (typeof win.toast === 'function') win.toast('Diagnostics log copied.'); }
      catch (_) { if (typeof win.toast === 'function') win.toast('Could not copy automatically. Open Settings and use Copy diagnostics log.'); }
      return text;
    }
    doc.addEventListener('keydown', e => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); copy(); }
    }, true);

    // Settings: a small "Copy diagnostics log" row, added after each render.
    function addSettingsButton() {
      try {
        if (g('view') !== 'Settings' || g('draft')) return;
        const app = doc.getElementById('app');
        if (!app || doc.getElementById('crmDiagnosticsPanel')) return;
        const section = doc.createElement('section');
        section.className = 'panel';
        section.id = 'crmDiagnosticsPanel';
        section.innerHTML = '<h3>Diagnostics log</h3><p class="muted">If buttons stop responding, refresh, then copy this log and send it to support. Shortcut: Ctrl+Shift+D.</p><button type="button" id="crmDiagnosticsCopy">Copy diagnostics log</button>';
        app.appendChild(section);
        section.querySelector('button').addEventListener('click', copy);
      } catch (_) {}
    }
    win.addEventListener('load', () => {
      const prev = win.render;
      if (typeof prev === 'function' && !prev.__diagnostics) {
        const wrapped = function () { const out = prev.apply(this, arguments); addSettingsButton(); return out; };
        wrapped.__diagnostics = true;
        win.render = wrapped;
      }
      addSettingsButton();
    }, { once: true });

    return { add: log.add, read: log.read, dump: log.dump, clear: log.clear, copy, state };
  }

  if (typeof module === 'object' && module.exports) module.exports = { makeLog, install, KEY, MAX };
  if (root && root.document && !root.crmDiagnostics) root.crmDiagnostics = install(root);
})(typeof window !== 'undefined' ? window : null);
