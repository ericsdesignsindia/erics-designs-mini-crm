// In-app confirm box (2026-11-28).
// The CRM's handlers call the browser's blocking confirm(). While a native
// confirm is open the page freezes, and in the Windows app it can open behind
// the window, so buttons look dead. This replaces confirm() for actions that a
// click started: the click's handler is told "not confirmed" right away, the
// CRM shows its own confirm box, and when the user chooses OK the same click is
// replayed with that message pre-approved, so the handler runs to completion.
// Anything not started by a click (keyboard, background sync) keeps the native
// confirm, so no action is ever lost or run without approval.
(function (root) {
  'use strict';
  const TRIGGER_WINDOW_MS = 1000;
  const APPROVAL_TTL_MS = 5000;
  // Handlers that change data before asking cannot be safely re-run.
  const NATIVE_ONLY = [/is already used by another document/i];

  function createConfirm(opts) {
    const now = opts.now || (() => Date.now());
    const nativeConfirm = opts.nativeConfirm;
    const showDialog = opts.showDialog; // (message, onAnswer(ok)) => void
    const log = opts.log || (() => {});
    let lastClick = null; // { target, at }
    // Messages the user approved for the click being replayed. Each approval is
    // single-use and expires quickly, so a later click always asks again.
    let history = [];
    const approvals = new Set();
    let approvalsUntil = 0;

    function noteClick(target) {
      if (!target || !target.closest) return;
      const el = target.closest('button, a, [onclick], [role="button"]');
      // Never replay clicks on form fields: their state already changed once.
      if (!el || /^(INPUT|SELECT|TEXTAREA|OPTION)$/.test(el.tagName)) { lastClick = null; return; }
      lastClick = { target: el, at: now() };
    }

    function confirmReplacement(message) {
      const text = String(message == null ? '' : message);
      if (approvals.has(text) && now() <= approvalsUntil) { approvals.delete(text); return true; }
      const click = lastClick;
      const fromClick = click && now() - click.at <= TRIGGER_WINDOW_MS;
      if (!fromClick || NATIVE_ONLY.some(re => re.test(text))) {
        log('confirm-native', text);
        return nativeConfirm(text);
      }
      lastClick = null;
      if (now() > approvalsUntil) history = [];
      log('confirm-in-app', text);
      showAndMark(text, ok => {
        log('confirm-answer', (ok ? 'OK ' : 'Cancel ') + text);
        if (!ok) { history = []; approvals.clear(); return; }
        // Re-approve every prompt this click already passed, so a handler that
        // asks twice does not ask the first question again on replay.
        history.push(text);
        approvals.clear();
        history.forEach(m => approvals.add(m));
        approvalsUntil = now() + APPROVAL_TTL_MS;
        asked = false;
        click.target.click();
        // Nothing more to ask: drop unused approvals so a later click always asks again.
        if (!asked) { history = []; approvals.clear(); approvalsUntil = 0; }
      });
      return false;
    }
    let asked = false;
    const baseShow = showDialog;
    function showAndMark(text, cb) { asked = true; baseShow(text, cb); }

    return { confirm: confirmReplacement, noteClick, approvals };
  }

  function buildDialog(doc) {
    let dialog = doc.getElementById('crmConfirmDialog');
    if (dialog) return dialog;
    dialog = doc.createElement('dialog');
    dialog.id = 'crmConfirmDialog';
    dialog.className = 'client-form crm-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'crmConfirmMessage');
    dialog.innerHTML = '<p id="crmConfirmMessage" class="crm-confirm-message"></p>' +
      '<div class="actions crm-confirm-actions"><button type="button" data-answer="cancel">Cancel</button>' +
      '<button type="button" class="primary" data-answer="ok">OK</button></div>';
    doc.body.appendChild(dialog);
    return dialog;
  }

  function install(win) {
    const doc = win.document;
    const nativeConfirm = win.confirm.bind(win);
    const diag = () => win.crmDiagnostics;
    let pending = null;

    function showDialog(message, onAnswer) {
      const dialog = buildDialog(doc);
      if (pending) pending(false);
      dialog.querySelector('#crmConfirmMessage').textContent = message;
      const destructive = /delete|remove|discard|permanently|cancel unpaid|cannot be undone|lost/i.test(message);
      const ok = dialog.querySelector('[data-answer="ok"]');
      ok.textContent = /^Delete|delete .*\?$/i.test(message) ? 'Delete' : 'OK';
      ok.classList.toggle('danger', destructive);
      let done = false;
      const finish = answer => {
        if (done) return; done = true; pending = null;
        if (dialog.open) dialog.close();
        onAnswer(answer);
      };
      pending = finish;
      dialog.onclick = e => {
        const b = e.target.closest && e.target.closest('[data-answer]');
        if (b) { e.stopPropagation(); finish(b.dataset.answer === 'ok'); }
      };
      dialog.oncancel = e => { e.preventDefault(); finish(false); };
      if (!dialog.open) dialog.showModal();
      (destructive ? dialog.querySelector('[data-answer="cancel"]') : ok).focus();
    }

    const api = createConfirm({
      nativeConfirm,
      showDialog,
      log: (kind, detail) => { const d = diag(); if (d && d.add) d.add(kind, detail, d.state && d.state()); }
    });
    doc.addEventListener('click', e => {
      if (e.target && e.target.closest && e.target.closest('#crmConfirmDialog')) return;
      api.noteClick(e.target);
    }, true);
    win.confirm = api.confirm;
    return api;
  }

  if (typeof module === 'object' && module.exports) module.exports = { createConfirm, NATIVE_ONLY };
  if (root && root.document && typeof root.confirm === 'function' && !root.crmConfirm) root.crmConfirm = install(root);
})(typeof window !== 'undefined' ? window : null);
