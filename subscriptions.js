// Vendor subscriptions: screen and automatic bills (2026-12-03).
// Rules live in subscriptions-engine.js. Records are db.recurringExpenses, shared
// with Accounts "Recurring costs". Each payment date creates a Pending vendor bill
// 3 days ahead; "Mark paid" on the bill records the expense as usual.
// CRM globals (db, view, draft, recordDraft, today, uid, erpToken) are top-level
// let/const, so they are used bare here, not through window.
(function () {
  'use strict';
  if (window.__subscriptionsInstalled || !window.crmSubscriptions) return;
  window.__subscriptionsInstalled = true;
  const S = window.crmSubscriptions;
  const VIEW = 'Subscriptions';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v, cur) => (cur === 'AED' ? 'AED ' : '₹') + (Number(v) || 0).toLocaleString(cur === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const list = () => (Array.isArray(db.recurringExpenses) ? db.recurringExpenses : []);
  const STATUS = { active: 'Active', paused: 'Paused', stopped: 'Stopped', ended: 'Finished' };
  const statusOf = s => (s.status && STATUS[s.status] ? s.status : 'active');
  const categories = () => (typeof financeCategories !== 'undefined' && Array.isArray(financeCategories) ? financeCategories : ['Software & subscriptions', 'Hosting & domains', 'General']);

  // Only owners may add bills (the server refuses staff), so only owner logins create them.
  function isOwner() {
    try {
      const token = typeof erpToken !== 'undefined' ? erpToken : '';
      if (!token) return false;
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload.role === 'owner';
    } catch (_) { return false; }
  }

  // ----- automatic bills -----

  let running = false;
  function generateDue(opts) {
    if (running || typeof db === 'undefined' || !db || !list().length || !isOwner()) return 0;
    if ((typeof draft !== 'undefined' && draft) || (typeof recordDraft !== 'undefined' && recordDraft)) return 0;
    const now = today();
    const existing = new Set((db.vendorBills || []).map(b => b.id));
    const work = [];
    list().forEach(s => S.duePeriods(s, now, existing).forEach(p => work.push({ s, p })));
    if (!work.length) return 0;
    running = true;
    let created = [];
    try {
      commitChange(() => {
        created = [];
        db.vendorBills = Array.isArray(db.vendorBills) ? db.vendorBills : [];
        work.sort((a, b) => a.p.date.localeCompare(b.p.date)).forEach(({ s, p }) => {
          const bill = S.buildBill(s, p);
          db.vendorBills.push(bill);
          s.generated = s.generated || {};
          s.generated[p.key] = bill.id;
          created.push(bill);
          if (!s.status) s.status = 'active';
          const prog = S.progress(s, now);
          if (prog.finished) s.status = 'ended';
          // Keep the Accounts recurring-cost forecast pointing at the next payment.
          if (prog.next) s.nextDate = prog.next.date;
        });
      }, `Created ${work.length} subscription bill${work.length === 1 ? '' : 's'}`);
    } finally { running = false; }
    if (created.length && !(opts && opts.quiet)) toast(`Subscription bill${created.length === 1 ? '' : 's'} ready to pay: ${created.map(b => b.vendor + ' ' + money(b.amount, b.currency) + ' due ' + b.due).join(', ')}.`);
    return created.length;
  }
  document.addEventListener('erp-workspace-loaded', () => setTimeout(() => generateDue(), 2000));
  setInterval(() => { if (!document.hidden) generateDue(); }, 30 * 60 * 1000);

  // ----- add / edit form -----

  function open(id) {
    const found = list().find(s => s.id === id);
    const s = found ? JSON.parse(JSON.stringify(found)) : {
      id: uid(), name: '', vendor: '', category: 'Software & subscriptions', amount: '', currency: 'INR', frequency: 'Monthly',
      startDate: today(), payments: null, status: 'active', note: '', generated: {}, created: new Date().toISOString()
    };
    if (!s.startDate) s.startDate = S.startOf(s) || today();
    recordDraft = s;
    const started = Object.keys(s.generated || {}).length > 0;
    modal(found ? 'Edit subscription' : 'New subscription', `
      <label>Subscription<input id="sub-name" value="${esc(s.name)}" placeholder="e.g. Canva Pro" required></label>
      <label>Vendor (paid to)<input id="sub-vendor" value="${esc(s.vendor || '')}" placeholder="e.g. Canva" required></label>
      <label>Amount each payment<input id="sub-amount" type="number" min="0.01" step="0.01" value="${esc(s.amount)}" required></label>
      <label>Currency<select id="sub-currency"><option${s.currency !== 'AED' ? ' selected' : ''}>INR</option><option${s.currency === 'AED' ? ' selected' : ''}>AED</option></select></label>
      <label>How often<select id="sub-frequency">${Object.keys(S.STEP).map(f => `<option${f === s.frequency ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
      <label>Expense category<select id="sub-category">${categories().map(c => `<option${c === s.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label>First payment date<input id="sub-start" type="date" value="${esc(s.startDate)}" ${started ? 'disabled' : ''} required></label>
      <label>Number of payments<input id="sub-payments" type="number" min="1" max="240" step="1" value="${esc(s.payments == null ? '' : s.payments)}" placeholder="Blank = until stopped"></label>
      <label class="full">Note (optional)<input id="sub-note" value="${esc(s.note || '')}" placeholder="e.g. Team plan, 3 seats"></label>
      <p class="sub full" id="sub-preview"></p>
      <p class="sub full">A bill to pay is created ${S.BILL_AHEAD_DAYS} days before each payment date. Use Mark paid on the bill once paid; that records the expense. ${started ? 'Changes apply to the next bills; bills already created stay as they are.' : ''}</p>`,
      () => save(s.id, !found));
    document.getElementById('recordForm').addEventListener('input', preview);
    preview();
  }

  function readForm(base) {
    const val = id => (document.getElementById(id) || {}).value;
    const payments = String(val('sub-payments') || '').trim();
    return {
      ...base,
      name: String(val('sub-name') || '').trim(),
      vendor: String(val('sub-vendor') || '').trim(),
      amount: Math.round((Number(val('sub-amount')) || 0) * 100) / 100,
      currency: val('sub-currency') === 'AED' ? 'AED' : 'INR',
      frequency: S.STEP[val('sub-frequency')] ? val('sub-frequency') : 'Monthly',
      category: val('sub-category') || base.category,
      startDate: val('sub-start') || base.startDate,
      payments: payments === '' ? null : Number(payments),
      note: String(val('sub-note') || '').trim()
    };
  }

  function preview() {
    const box = document.getElementById('sub-preview');
    if (!box || !recordDraft) return;
    const s = readForm(recordDraft);
    if (S.validate(s)) { box.textContent = ''; return; }
    const due = S.duePeriods({ ...s, status: 'active' }, today(), new Set((db.vendorBills || []).map(b => b.id)));
    const p = S.progress(s, today());
    box.innerHTML = `About <b>${esc(money(S.monthlyCost(s), s.currency))}</b> a month.`
      + (s.payments ? ` ${esc(s.payments)} payments, the last on ${esc(p.lastDate)}.` : ' Paid until you stop it.')
      + (due.length ? ` <b>${due.length} bill${due.length === 1 ? '' : 's'} will be created as soon as you save</b> (payment dates within ${S.BILL_AHEAD_DAYS} days or already passed).` : '');
  }

  function save(id, isNew) {
    const error = document.getElementById('recordError');
    const s = readForm(recordDraft || list().find(x => x.id === id));
    const problem = S.validate(s);
    if (problem) { if (error) error.textContent = problem; return; }
    if (!s.status || s.status === 'ended') s.status = 'active';
    const due = S.duePeriods(s, today(), new Set((db.vendorBills || []).map(b => b.id)));
    const past = due.filter(p => p.date < today());
    if (past.length && !confirm(`Saving creates ${past.length} bill${past.length === 1 ? '' : 's'} for payment dates already passed (${past.map(p => p.label).join(', ')}). Continue?`)) return;
    const next = S.progress(s, today()).next;
    if (next) s.nextDate = next.date;
    if (commitChange(() => {
      db.recurringExpenses = Array.isArray(db.recurringExpenses) ? db.recurringExpenses : [];
      const at = db.recurringExpenses.findIndex(x => x.id === s.id);
      if (at >= 0) db.recurringExpenses.splice(at, 1, s); else db.recurringExpenses.push(s);
    }, `${isNew ? 'Added' : 'Updated'} subscription ${s.name}`)) {
      closeSaved();
      toast(isNew ? 'Subscription saved.' : 'Subscription updated.');
      generateDue();
    }
  }

  function setStatus(id, status) {
    const s = list().find(x => x.id === id);
    if (!s) return;
    if (status === 'stopped' && !confirm(`Stop ${s.name}? No more bills will be created. Bills already created stay.`)) return;
    let skip = [];
    if (status === 'active' && statusOf(s) === 'paused') {
      skip = S.duePeriods({ ...s, status: 'active' }, today(), new Set((db.vendorBills || []).map(b => b.id))).filter(p => p.date < today());
      if (skip.length && confirm(`While paused, ${skip.length} payment date${skip.length === 1 ? '' : 's'} passed (${skip.map(p => p.label).join(', ')}). Create bills for those too? Choose Cancel to skip them.`)) skip = [];
    }
    if (commitChange(() => {
      s.status = status;
      if (status === 'stopped') s.stoppedOn = today();
      if (skip.length) { s.generated = s.generated || {}; skip.forEach(p => { s.generated[p.key] = 'skipped'; }); }
    }, `Subscription ${s.name}: ${STATUS[status]}`)) {
      toast(`${s.name} ${STATUS[status].toLowerCase()}.`);
      if (status === 'active') generateDue();
    }
  }

  // ----- page -----

  function pageHtml() {
    const now = today();
    const items = list().slice().sort((a, b) => (statusOf(a) === 'active' ? 0 : 1) - (statusOf(b) === 'active' ? 0 : 1) || String(a.name).localeCompare(String(b.name)));
    const monthly = {};
    items.filter(s => statusOf(s) === 'active').forEach(s => { monthly[s.currency || 'INR'] = (monthly[s.currency || 'INR'] || 0) + S.monthlyCost(s); });
    const openBills = (db.vendorBills || []).filter(b => b.autoSubscription && b.status !== 'Paid').sort((a, b) => String(a.due).localeCompare(String(b.due)));
    const totals = Object.keys(monthly).length
      ? `<div class="ledger-totals-grid">${Object.entries(monthly).map(([c, v]) => `<div class="ledger-total"><b>${esc(c)}</b><span>Active subscriptions cost about ${esc(money(v, c))} a month</span></div>`).join('')}</div>` : '';
    const billsHtml = openBills.length
      ? `<h3>Bills to pay</h3><div class="outsourcing-report-scroll"><table class="outsourcing-report-table ledger-table"><thead><tr><th>Due</th><th>Vendor</th><th>For</th><th>Amount</th><th></th></tr></thead><tbody>${openBills.map(b => `<tr class="${b.due < now ? 'is-overdue' : ''}"><td data-label="Due">${esc(b.due)}${b.due < now ? ' <span class="ledger-tag is-overdue">Overdue</span>' : ''}</td><td data-label="Vendor">${esc(b.vendor)}</td><td data-label="For">${esc(b.note)}</td><td data-label="Amount" class="num">${esc(money(b.amount, b.currency))}</td><td><button type="button" class="smallbtn" onclick="markVendorBillPaid('${esc(b.id)}')">Mark paid</button></td></tr>`).join('')}</tbody></table></div>` : '';
    const rows = items.map(s => {
      const st = statusOf(s);
      const p = S.validate(s) ? null : S.progress(s, now);
      const actions = [
        `<button type="button" class="smallbtn" onclick="crmSubscriptionUi.open('${esc(s.id)}')">Edit</button>`,
        st === 'active' ? `<button type="button" class="smallbtn" onclick="crmSubscriptionUi.setStatus('${esc(s.id)}','paused')">Pause</button>` : '',
        st === 'paused' ? `<button type="button" class="smallbtn" onclick="crmSubscriptionUi.setStatus('${esc(s.id)}','active')">Resume</button>` : '',
        st === 'active' || st === 'paused' ? `<button type="button" class="smallbtn" onclick="crmSubscriptionUi.setStatus('${esc(s.id)}','stopped')">Stop</button>` : ''
      ].join('');
      return `<tr class="retainer-row is-${esc(st)}">
        <td data-label="Subscription">${esc(s.name)}${S.validate(s) ? ' <small class="ledger-note">Add a vendor to start creating bills</small>' : ''}</td>
        <td data-label="Vendor">${esc(s.vendor || '—')}</td>
        <td data-label="Amount" class="num">${esc(money(s.amount, s.currency))}<small> ${esc((s.frequency || 'Monthly').toLowerCase())}</small></td>
        <td data-label="Next payment">${p && p.next && st === 'active' ? esc(p.next.date) : '—'}</td>
        <td data-label="Bills">${p ? p.billed : 0}${p && p.total ? ' of ' + p.total : ''}</td>
        <td data-label="Status"><span class="ledger-tag is-${esc(st)}">${esc(STATUS[st])}</span></td>
        <td class="retainer-actions">${actions}</td></tr>`;
    }).join('');
    const table = items.length
      ? `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table ledger-table retainer-table"><thead><tr><th>Subscription</th><th>Vendor</th><th>Amount</th><th>Next payment</th><th>Bills</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="sub">No subscriptions yet.</p>';
    return pageHeader('Vendor subscriptions.', '<button type="button" class="primary" onclick="crmSubscriptionUi.open()">+ New subscription</button>', `Tools and services you pay for on a schedule. A bill to pay appears ${S.BILL_AHEAD_DAYS} days before each payment date.`)
      + `<section class="panel retainers-page">${totals}${billsHtml}<h3>Subscriptions</h3>${table}</section>`;
  }

  function addNavButton() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#9851;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => window.nav(VIEW);
    const anchor = nav.querySelector('[title="Retainers"]') || nav.querySelector('[title="Ledger"]') || nav.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button); else nav.append(button);
  }
  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Subscriptions More entry failed', error); }

  function afterRender() {
    try {
      const app = document.getElementById('app');
      if (app && view === VIEW && !draft) app.innerHTML = pageHtml();
      addNavButton();
    } catch (error) { console.error('Subscriptions render error', error); }
  }

  window.crmSubscriptionUi = { open, setStatus, generateDue };
  if (typeof window.render === 'function') {
    const previous = window.render;
    window.render = function () { const out = previous.apply(this, arguments); afterRender(); return out; };
  }
})();
