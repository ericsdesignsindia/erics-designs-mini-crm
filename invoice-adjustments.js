// Invoice adjustments: TDS deducted, discount allowed, write-off (2026-11-28).
// Clients in India often deduct TDS, so an invoice never gets paid in full in cash
// and stays "overdue" forever. An adjustment settles that part of the invoice
// without pretending cash came in: it reduces the invoice balance (and status),
// but never counts as a payment or as income in Accounts (cash basis).
// Stored on the invoice as doc.adjustments = [{ id, date, type, amount, note }].
(function (root) {
  'use strict';
  const TYPES = ['TDS', 'Discount', 'Write-off'];
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function adjustedTotal(doc) {
    return round2(((doc && doc.adjustments) || []).reduce((sum, a) => sum + (Number(a && a.amount) > 0 ? Number(a.amount) : 0), 0));
  }

  // Wrap a totals() function so balance accounts for adjustments; paid stays cash only.
  function withAdjustments(baseTotals) {
    const wrapped = function (doc) {
      const t = baseTotals.apply(this, arguments);
      if (!t || !doc || doc.type !== 'Invoice') return t;
      const adjusted = adjustedTotal(doc);
      if (!adjusted) return t;
      return { ...t, adjusted, balance: round2(t.balance - adjusted) };
    };
    wrapped.__adjustments = true;
    return wrapped;
  }

  if (typeof module === 'object' && module.exports) { module.exports = { withAdjustments, adjustedTotal, TYPES }; return; }
  if (!root || root.crmAdjustments) return;

  if (typeof root.totals === 'function' && !root.totals.__adjustments) root.totals = withAdjustments(root.totals);

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // CRM globals (db, today, fmt, uid) are top-level let/const, not window properties, so use them bare.
  // The CRM keeps its data in a top-level 'let db', which is not a window property.
  const data = () => (typeof db !== 'undefined' ? db : root.db) || {};
  const findDoc = id => (data().documents || []).find(d => d.id === id);

  function open(docId) {
    const doc = findDoc(docId);
    if (!doc || doc.type !== 'Invoice') return;
    const balance = Number(totals(doc).balance) || 0;
    if (balance <= 0.005) { toast('This invoice has nothing left to settle.'); return; }
    const options = TYPES.map(t => `<option value="${t}">${t === 'TDS' ? 'TDS deducted by client' : t === 'Discount' ? 'Discount allowed' : 'Write-off (will not be paid)'}</option>`).join('');
    modal(`Settle part of ${esc(doc.number)}`, `
      <label>Type<select id="adj-type">${options}</select></label>
      <label>Amount<input id="adj-amount" type="number" min="0.01" step="0.01" max="${balance}" value="${balance}" required></label>
      <label>Date<input id="adj-date" type="date" value="${esc(today())}" required></label>
      <label>Note<input id="adj-note" placeholder="e.g. 10% u/s 194J, certificate pending"></label>
      <p class="sub span2">Balance due on ${esc(doc.number)}: ${esc(fmt(doc, balance))}. This settles the amount without recording cash received.</p>`, () => save(docId));
  }

  function save(docId) {
    const doc = findDoc(docId);
    const val = id => (document.getElementById(id) || {}).value || '';
    const error = document.getElementById('recordError');
    const type = TYPES.includes(val('adj-type')) ? val('adj-type') : 'TDS';
    const amount = round2(Number(val('adj-amount')));
    const date = val('adj-date');
    const note = val('adj-note').trim().slice(0, 120);
    const balance = doc ? Number(totals(doc).balance) || 0 : 0;
    if (!doc) return;
    if (!(amount > 0)) { if (error) error.textContent = 'Enter an amount above zero.'; return; }
    if (amount > balance + 0.005) { if (error) error.textContent = `The amount cannot be more than the balance due (${fmt(doc, balance)}).`; return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { if (error) error.textContent = 'Choose a date.'; return; }
    const entry = { id: uid(), date, type, amount, note };
    if (commitChange(() => { doc.adjustments = Array.isArray(doc.adjustments) ? doc.adjustments : []; doc.adjustments.push(entry); doc.updated = new Date().toISOString(); }, `${type} of ${fmt(doc, amount)} recorded on ${doc.number}`)) {
      closeSaved();
      toast(`${type} recorded on ${doc.number}.`);
    }
  }

  function remove(docId, adjustmentId) {
    const doc = findDoc(docId);
    const entry = doc && (doc.adjustments || []).find(a => a.id === adjustmentId);
    if (!entry) return;
    if (!confirm(`Remove the ${entry.type} of ${fmt(doc, entry.amount)} from ${doc.number}? The invoice balance goes back up.`)) return;
    if (commitChange(() => { doc.adjustments = doc.adjustments.filter(a => a.id !== adjustmentId); doc.updated = new Date().toISOString(); }, `Removed ${entry.type} from ${doc.number}`)) {
      toast(`${entry.type} removed from ${doc.number}.`);
    }
  }

  root.crmAdjustments = { open, remove, TYPES };
})(typeof window !== 'undefined' ? window : null);
