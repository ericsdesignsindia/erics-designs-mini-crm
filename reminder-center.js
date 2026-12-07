// Ready-to-send payment reminders (2026-12-07).
// Adds "Reminders due" to the Payment reminders page: for every client with a
// reminder due today or earlier, one professional message (per currency) lists
// all their unpaid invoices, balances, days overdue, the total and how to pay.
// Copy, WhatsApp (opens the chat with the text) and Email (sent through Gmail).
// Only a successful Gmail send records the reminder as sent automatically;
// after Copy or WhatsApp use "Record as sent". Nothing is ever sent unasked.
// CRM globals (db, view, draft, today, toast, modal, commitChange) are used bare.
(function () {
  'use strict';
  if (window.__reminderCenterInstalled) return;
  const core = window.crmPaymentReminderCore;
  const M = window.crmReminderMessages;
  if (!core || !M) return;
  window.__reminderCenterInstalled = true;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v, cur) => (cur === 'AED' ? 'AED ' : '₹') + (Number(v) || 0).toLocaleString(cur === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const stageLabel = key => ((core.STAGES.find(s => s.key === key) || {}).label || 'Reminder');

  // One group per client and currency that has at least one reminder due.
  function dueGroups() {
    const now = today();
    const groups = new Map();
    core.pendingRows().forEach(({ documentRow: doc }) => {
      const client = core.clientFor(doc) || {};
      const cur = core.currency(doc);
      const key = (client.id || (doc.client && doc.client.name) || doc.id) + '|' + cur;
      const { next, due } = core.datesAndNext(doc);
      const isDue = Boolean(next && due && due <= now);
      if (!groups.has(key)) groups.set(key, { key, client, cur, docs: [], due: [] });
      const g = groups.get(key);
      g.docs.push(doc);
      if (isDue) g.due.push({ doc, stage: next.key });
    });
    return [...groups.values()].filter(g => g.due.length).sort((a, b) => String(a.client.name || '').localeCompare(String(b.client.name || '')));
  }

  function messageFor(g, channel) {
    const stageOf = new Map(g.due.map(d => [d.doc.id, d.stage]));
    return M.build({
      clientName: g.client.name || (g.docs[0].client && g.docs[0].client.name) || '',
      contact: g.client.contact || (g.docs[0].client && g.docs[0].client.contact) || '',
      currency: g.cur,
      today: today(),
      business: db.settings || {},
      senderName: '',
      channel,
      invoices: g.docs.map(doc => {
        const t = totals(doc) || {};
        return {
          kind: doc.type === 'Proforma' ? 'Proforma' : 'Invoice',
          number: doc.number, date: doc.date, due: doc.due,
          project: doc.project || (doc.items || []).map(i => i && i.name).filter(Boolean).slice(0, 3).join(', '),
          total: Number(t.total) || 0, paid: Number(t.paid) || 0, adjusted: Number(t.adjusted) || 0,
          balance: core.balance(doc), stage: stageOf.get(doc.id)
        };
      })
    });
  }

  const groupByKey = key => dueGroups().find(g => g.key === key);

  function panelHtml() {
    const groups = dueGroups();
    if (!groups.length) return '<section class="panel reminder-center" id="reminderCenter"><h2>Reminders due</h2><p class="sub">No reminders are due today. They appear here automatically on each reminder date.</p></section>';
    const cards = groups.map(g => {
      const msg = messageFor(g, 'whatsapp');
      const stages = [...new Set(g.due.map(d => stageLabel(d.stage)))].join(', ');
      return `<article class="reminder-card" data-key="${esc(g.key)}">
        <header><div><b>${esc(g.client.name || 'Client')}</b><small>${esc(stages)} · ${esc(g.due.map(d => d.doc.number).join(', '))}</small></div><b class="reminder-total">${esc(money(msg.total, g.cur))}</b></header>
        <textarea class="reminder-text" rows="12" aria-label="Reminder message for ${esc(g.client.name || 'client')}">${esc(msg.text)}</textarea>
        <div class="reminder-actions">
          <button type="button" onclick="crmReminderCenter.copy('${esc(g.key)}')">Copy</button>
          <button type="button" onclick="crmReminderCenter.whatsapp('${esc(g.key)}')">WhatsApp</button>
          <button type="button" onclick="crmReminderCenter.email('${esc(g.key)}')">Email</button>
          <button type="button" class="linklike" onclick="crmReminderCenter.recordSent('${esc(g.key)}')">Record as sent</button>
        </div></article>`;
    }).join('');
    return `<section class="panel reminder-center" id="reminderCenter"><h2>Reminders due <span class="counts">${groups.length}</span></h2><p class="sub">Messages are prepared automatically. Edit if needed, then send. WhatsApp opens the client's chat with the text ready; press send there and click Record as sent.</p>${cards}</section>`;
  }

  const textFor = key => { const box = document.querySelector(`.reminder-card[data-key="${CSS.escape(key)}"] .reminder-text`); return box ? box.value : ''; };

  async function copy(key) {
    try { await navigator.clipboard.writeText(textFor(key)); toast('Reminder copied. Paste it into WhatsApp or email.'); }
    catch (_) { toast('Could not copy automatically. Select the text and copy it.'); }
  }

  function whatsapp(key) {
    const g = groupByKey(key);
    if (!g) return;
    let phone = String(g.client.phone || (g.docs[0].client && g.docs[0].client.phone) || '').replace(/\D/g, '');
    if (!phone) { toast('Add the client WhatsApp number, including country code, first.'); return; }
    if (phone.length === 10) phone = '91' + phone;
    if (!confirm(`Open WhatsApp to ${g.client.name || 'the client'} (+${phone}) with this reminder ready to send?`)) return;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(textFor(key))}`, '_blank', 'noopener');
    toast('WhatsApp opened. After you send it, click Record as sent.');
  }

  function email(key) {
    const g = groupByKey(key);
    if (!g) return;
    const msg = messageFor(g, 'email');
    const edited = textFor(key);
    // Keep the owner's edits; switch WhatsApp bold (*text*) to plain text for email.
    const body = edited ? edited.replace(/\*([^*\n]+)\*/g, '$1').replace(/^• /gm, '- ') : msg.text;
    modal('Email payment reminder', `<label class="full">To<input id="reminder-email-to" type="email" value="${esc(g.client.email || (g.docs[0].client && g.docs[0].client.email) || '')}" required></label>
      <label class="full">Subject<input id="reminder-email-subject" value="${esc(msg.subject)}" required></label>
      <label class="full">Message<textarea id="reminder-email-body" rows="14">${esc(body)}</textarea></label>
      <p class="sub full">Sent from your connected Gmail. The reminder is recorded as sent once Gmail confirms.</p>`, () => sendEmail(key));
  }

  async function sendEmail(key) {
    const val = id => (document.getElementById(id) || {}).value || '';
    const error = document.getElementById('recordError');
    const to = val('reminder-email-to').trim(), subject = val('reminder-email-subject').trim(), body = val('reminder-email-body').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !subject || !body) { if (error) error.textContent = 'Add a valid email address, subject and message.'; return; }
    const button = document.querySelector('#recordForm button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Sending…'; }
    try {
      await window.erpApi.sendGmail({ to, subject, body });
      const g = groupByKey(key);
      record(g, `Emailed payment reminder to ${to}`, { to, subject, body });
      closeSaved();
      toast('Reminder emailed and recorded as sent.');
    } catch (err) {
      if (error) error.textContent = (err && err.message) || 'Could not send. Check the Gmail connection in Settings, or copy the message instead.';
      if (button) { button.disabled = false; button.textContent = 'Save'; }
    }
  }

  function record(g, message, emailLog) {
    if (!g) return false;
    const now = today();
    return commitChange(() => {
      g.due.forEach(({ doc, stage }) => { core.ensureReminder(doc).sent[stage] = now; });
      if (emailLog) {
        db.emailLog = Array.isArray(db.emailLog) ? db.emailLog : [];
        db.emailLog.push({ id: uid(), clientId: g.client.id || '', to: emailLog.to, subject: emailLog.subject, body: emailLog.body, sentAt: new Date().toISOString(), status: 'Sent' });
      }
    }, message);
  }

  function recordSent(key) {
    const g = groupByKey(key);
    if (!g) return;
    const list = g.due.map(d => `${stageLabel(d.stage).toLowerCase()} for ${d.doc.number}`).join(', ');
    if (!confirm(`Record ${list} as sent today? This only updates the reminder history.`)) return;
    if (record(g, `Recorded payment reminder sent to ${g.client.name || 'client'}`)) toast('Recorded as sent.');
  }

  // Once a day, say how many reminders are waiting.
  function dailyNudge() {
    try {
      const n = dueGroups().length;
      const key = 'crm-reminders-nudged';
      if (!n || localStorage.getItem(key) === today()) return;
      localStorage.setItem(key, today());
      toast(`${n} payment reminder${n === 1 ? ' is' : 's are'} ready to send. Open Accounts → Payment reminders.`);
    } catch (_) {}
  }
  document.addEventListener('erp-workspace-loaded', () => setTimeout(dailyNudge, 3000));

  function afterRender() {
    try {
      if (view !== 'Payment reminders' || draft) return;
      const app = document.getElementById('app');
      if (!app) return;
      const existing = document.getElementById('reminderCenter');
      const html = panelHtml();
      if (existing) { existing.outerHTML = html; return; }
      const header = app.querySelector('header, .page-header');
      if (header && header.parentNode === app) header.insertAdjacentHTML('afterend', html); else app.insertAdjacentHTML('afterbegin', html);
    } catch (error) { console.error('Reminder center error', error); }
  }

  window.crmReminderCenter = { copy, whatsapp, email, recordSent, dueGroups, messageFor };
  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () { const out = previous.apply(this, arguments); afterRender(); return out; };
  }
})();
