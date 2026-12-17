'use strict';

/*
 * Money out on an invoice: an internal panel under the invoice editor that lists the provider
 * (Outsourced services) and Referral commission bills raised from that invoice, with what is
 * owed, paid and still due, and what Eric's Designs keeps so far. Never on the PDF, Word file,
 * WhatsApp text or client portal: it reads db.vendorBills and writes nothing to the document.
 *
 * Bills are linked by bill.sourceInvoiceId. Sums use the invoice's currency only (INR and AED
 * are never mixed); a linked bill in another currency is listed apart. "Mark paid" uses the same
 * markVendorBillPaid as the Outsourced and Commissions pages, so all three stay in step.
 */
(function (root) {
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const ORDER = { provider: 0, commission: 1, other: 2 };
  const kindOf = b => (b.category === 'Referral commission' || b.partnerId ? 'commission'
    : b.category === 'Outsourced services' || b.providerKey ? 'provider' : 'other');
  const currencyOf = b => b.currency || 'INR';

  // Pure: what has gone out (or is owed) against one invoice.
  function summary(state, doc, totalsFn) {
    const currency = (doc && doc.currency) || 'INR';
    const t = doc && typeof totalsFn === 'function' ? totalsFn(doc) : { total: 0, paid: 0 };
    const linked = ((state && state.vendorBills) || []).filter(b => b && doc && b.sourceInvoiceId === doc.id);
    const groups = new Map();
    const otherCurrency = [];
    linked.forEach(b => {
      if (currencyOf(b) !== currency) { otherCurrency.push({ id: b.id, name: b.vendor || '', currency: currencyOf(b), amount: round2(num(b.amount)), paid: b.status === 'Paid' }); return; }
      const kind = kindOf(b);
      const key = `${kind}|${b.providerKey || b.partnerId || String(b.vendor || '').trim().toLowerCase()}`;
      let g = groups.get(key);
      if (!g) { g = { key, kind, name: b.vendor || '', owed: 0, paid: 0, due: 0, openBillIds: [], nextDue: '', billIds: [] }; groups.set(key, g); }
      const amount = round2(num(b.amount));
      g.billIds.push(b.id);
      g.owed = round2(g.owed + amount);
      if (b.status === 'Paid') g.paid = round2(g.paid + amount);
      else {
        g.openBillIds.push(b.id);
        if (b.due && (!g.nextDue || b.due < g.nextDue)) g.nextDue = b.due;
      }
      g.due = round2(g.owed - g.paid);
    });
    const rows = [...groups.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name));
    rows.forEach(r => { r.id = r.billIds[0]; });
    const out = round2(rows.reduce((s, r) => s + r.owed, 0));
    const paidOut = round2(rows.reduce((s, r) => s + r.paid, 0));
    const clientPaid = round2(num(t.paid));
    return { currency, total: round2(num(t.total)), clientPaid, rows, out, paidOut, kept: round2(clientPaid - out), otherCurrency };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { summary };
  if (!root || !root.document || root.__moneyOutInstalled) return;
  root.__moneyOutInstalled = true;
  root.crmMoneyOut = { summary };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function money(value, currency) {
    const n = Number(value) || 0;
    const text = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : ''}${currency === 'AED' ? 'AED ' : '₹'}${text}`;
  }
  const LABEL = { provider: 'Provider', commission: 'Commission', other: 'Other bill' };

  function currentInvoice() {
    const d = typeof draft !== 'undefined' ? draft : null;
    return d && (d.type === 'Invoice' || d.type === 'Proforma') && Array.isArray(d.items) ? d : null;
  }

  function panelHtml(doc) {
    const docs = typeof db !== 'undefined' && db && Array.isArray(db.documents) ? db.documents : [];
    const kind = doc.type === 'Proforma' ? 'proforma' : 'invoice';
    const saved = docs.find(d => d && d.id === doc.id && d.type === doc.type);
    const head = `<div class="panel-head"><h3>Money out on this ${kind}</h3></div>
      <p class="sub outsourcing-hint">Internal. Provider and commission bills raised from this ${kind}. Never shown on the PDF, Word file, WhatsApp text or client portal.${kind === 'proforma' ? ' When the final invoice is sent, these bills move to it.' : ''}</p>`;
    if (!saved) return `${head}<p class="sub">Bills appear here once the ${kind} is saved and the client pays.</p>`;
    // A proforma is measured against the full deal value (qty x rate), not its advance lines.
    const measured = saved.type === 'Proforma'
      ? { ...saved, type: 'Invoice', items: (saved.items || []).map(item => { const copy = { ...item }; delete copy.proformaAmount; return copy; }) }
      : saved;
    const s = summary(db, measured, typeof totals === 'function' ? totals : null);
    const c = s.currency;
    const rows = s.rows.map(r => `<tr>
        <td data-label="Paid to"><b>${esc(r.name || '-')}</b> <small class="sub">${LABEL[r.kind]}</small></td>
        <td data-label="Owed" class="num">${esc(money(r.owed, c))}</td>
        <td data-label="Paid" class="num">${esc(money(r.paid, c))}</td>
        <td data-label="Still due" class="num">${esc(money(r.due, c))}${r.nextDue ? `<small class="sub"> by ${esc(r.nextDue)}</small>` : ''}</td>
        <td data-label="" class="actions">${r.openBillIds.map(id => `<button type="button" class="smallbtn" onclick="markVendorBillPaid('${esc(id)}')">Mark paid</button>`).join(' ') || 'Paid'}</td>
      </tr>`).join('');
    const table = s.rows.length
      ? `<div class="table-wrap"><table class="referral-table money-out-table"><thead><tr><th>Paid to</th><th class="num">Owed</th><th class="num">Paid</th><th class="num">Still due</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="sub">No provider or commission bills yet. They appear as the client pays.</p>';
    const other = s.otherCurrency.length
      ? `<p class="outsourcing-review">In another currency, not counted above: ${s.otherCurrency.map(o => esc(`${o.name} ${money(o.amount, o.currency)}${o.paid ? ' (paid)' : ''}`)).join(' · ')}</p>`
      : '';
    return `${head}
      <p class="outsourcing-summary">Client paid <b>${esc(money(s.clientPaid, c))}</b> of ${esc(money(s.total, c))}</p>
      ${table}${other}
      <p class="outsourcing-summary">You keep so far <b>${esc(money(s.kept, c))}</b> <small class="sub">(client paid − provider and commission owed; ${esc(money(s.paidOut, c))} of it already paid out)</small></p>`;
  }

  function renderPanel() {
    const app = document.getElementById('app');
    const doc = currentInvoice();
    let panel = document.getElementById('moneyOutPanel');
    if (!doc || !app) { if (panel) panel.remove(); return; }
    if (!panel) {
      panel = document.createElement('section');
      panel.className = 'panel outsourcing-panel money-out-panel';
      panel.id = 'moneyOutPanel';
    }
    panel.innerHTML = panelHtml(doc);
    // Just after the Outsourced services panel, so it does not drift to the end of the page.
    const outsourcing = document.getElementById('outsourcingPanel');
    if (outsourcing && outsourcing.parentNode === app) {
      if (outsourcing.nextElementSibling !== panel) app.insertBefore(panel, outsourcing.nextElementSibling);
    } else if (panel.parentNode !== app) {
      app.appendChild(panel);
    }
  }

  const safeRender = () => { try { renderPanel(); } catch (error) { console.error('Money out panel error', error); } };
  if (typeof root.render === 'function') {
    const renderBeforeMoneyOut = root.render;
    root.render = function () {
      const result = renderBeforeMoneyOut.apply(this, arguments);
      safeRender();
      return result;
    };
  }
  safeRender();
})(typeof window !== 'undefined' ? window : undefined);
