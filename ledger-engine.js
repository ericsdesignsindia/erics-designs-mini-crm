'use strict';

/*
 * Client payment ledger: pure, side-effect-free engine.
 *
 * Cash basis. Charged = Invoices (status not Draft/Cancelled) on their issue date.
 * Paid = recorded payments[] only. Proformas are never charges; their payments show as
 * advances unless an invoice carries a copy (sourceProformaId), which is then listed once
 * as the invoice payment. Quotations never appear. Currencies are never combined:
 * currency = doc.currency, anything other than 'AED' is INR.
 */
(function (root) {
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = v => Number(v) || 0;
  const EPSILON = 0.005;
  const MARKED_PAID_NOTE = 'Marked paid, no payment recorded — check';
  const KIND_ORDER = { invoice: 0, payment: 1, advance: 1, adjustment: 2 };
  const ADJUSTMENT_LABELS = { TDS: 'TDS deducted', Discount: 'Discount allowed', 'Write-off': 'Written off' };

  const currencyOf = doc => (doc && doc.currency === 'AED' ? 'AED' : 'INR');
  const nameKey = name => String(name == null ? '' : name).trim().toLowerCase();

  // Same link rules as the CRM's documentClient(): client.id, then clientId, then name.
  function resolveClientId(state, doc, index) {
    const clients = (state && state.clients) || [];
    const ref = (doc && doc.client) || {};
    const id = ref.id || doc.clientId;
    if (id && (index ? index.ids.has(id) : clients.some(c => c.id === id))) return id;
    const key = nameKey(ref.name);
    if (key) {
      const byName = index ? index.names.get(key) : clients.find(c => nameKey(c.name) === key);
      if (byName) return byName.id;
    }
    return id || (key ? 'name:' + key : '');
  }

  // Lookup maps so resolving many documents is not clients x documents.
  function clientIndex(state) {
    const ids = new Set();
    const names = new Map();
    ((state && state.clients) || []).forEach(c => {
      ids.add(c.id);
      const key = nameKey(c.name);
      if (key && !names.has(key)) names.set(key, c);
    });
    return { ids, names };
  }

  const isCountedInvoice = (doc, statusFn) => {
    if (!doc || doc.type !== 'Invoice') return false;
    const s = statusFn(doc);
    return s !== 'Draft' && s !== 'Cancelled';
  };

  function clientDocs(state, clientId, statusFn, preDocs) {
    const docs = preDocs || ((state && state.documents) || []).filter(d => resolveClientId(state, d) === clientId);
    return {
      invoices: docs.filter(d => isCountedInvoice(d, statusFn)),
      proformas: docs.filter(d => d.type === 'Proforma')
    };
  }

  // Proforma payments that an invoice already carries as a copy. Returns a Set of proforma payment objects.
  function copiedAdvances(proforma, invoices) {
    const claimed = new Set();
    const copies = [];
    invoices.forEach(inv => (inv.payments || []).forEach(p => {
      if (p && p.sourceProformaId === proforma.id) copies.push(p);
    }));
    const covered = new Set();
    const pass = same => (proforma.payments || []).forEach(pp => {
      if (covered.has(pp)) return;
      const copy = copies.find(c => !claimed.has(c) && same(pp, c));
      if (copy) { claimed.add(copy); covered.add(pp); }
    });
    pass((pp, c) => pp.id && c.id && pp.id === c.id);
    pass((pp, c) => String(pp.date || '') === String(c.date || '') && round2(num(pp.amount)) === round2(num(c.amount)));
    return covered;
  }

  function invoiceDetails(doc) {
    const what = doc.project || (doc.items && doc.items[0] && doc.items[0].name) || '';
    return what ? 'Invoice · ' + what : 'Invoice';
  }

  function buildEntries(state, clientId, currency, totalsFn, statusFn, today, preDocs) {
    const { invoices: allInvoices, proformas: allProformas } = clientDocs(state, clientId, statusFn, preDocs);
    const invoices = allInvoices.filter(d => currencyOf(d) === currency);
    const proformas = allProformas.filter(d => currencyOf(d) === currency);
    const entries = [];
    let overdueAmount = 0;
    let overdueSince = '';

    invoices.forEach(doc => {
      const t = totalsFn(doc) || {};
      const total = round2(num(t.total));
      const payments = doc.payments || [];
      const balance = t.balance !== undefined ? num(t.balance) : total - num(t.paid);
      const entry = {
        date: String(doc.date || ''), documentId: doc.id, number: doc.number || '',
        details: invoiceDetails(doc),
        charged: total, paid: 0, kind: 'invoice'
      };
      if (doc.due && String(doc.due) < today && balance > EPSILON) {
        entry.overdue = true;
        overdueAmount = round2(overdueAmount + balance);
        if (!overdueSince || String(doc.due) < overdueSince) overdueSince = String(doc.due);
      }
      if ((doc.status === 'Paid' || statusFn(doc) === 'Paid') && !payments.length) entry.note = MARKED_PAID_NOTE;
      entries.push(entry);
      payments.forEach(p => {
        const date = String(p.date || doc.date || '');
        const how = p.reference || p.method || p.mode || '';
        // A payment dated before its invoice is an advance: say so, so the credit balance makes sense.
        const advance = doc.date && date < String(doc.date);
        const details = advance
          ? 'Advance for ' + (doc.number || 'invoice') + (how ? ' · ' + how : '')
          : 'Payment · ' + (how || doc.project || 'Payment');
        entries.push({ date, documentId: doc.id, number: doc.number || '', details, charged: 0, paid: round2(num(p.amount)), kind: 'payment' });
      });
      (doc.adjustments || []).forEach(a => {
        if (!a || !(num(a.amount) > 0)) return;
        const label = ADJUSTMENT_LABELS[a.type] || 'Adjustment';
        entries.push({
          date: String(a.date || doc.date || ''), documentId: doc.id, number: doc.number || '',
          details: label + (a.note ? ' · ' + a.note : ''), adjustmentId: a.id,
          charged: 0, paid: 0, adjusted: round2(num(a.amount)), kind: 'adjustment'
        });
      });
    });

    proformas.forEach(pf => {
      const covered = copiedAdvances(pf, invoices);
      (pf.payments || []).forEach(p => {
        if (covered.has(p)) return;
        entries.push({
          date: String(p.date || pf.date || ''), documentId: pf.id, number: pf.number || '',
          details: 'Advance received (' + (pf.number || '') + ')',
          charged: 0, paid: round2(num(p.amount)), kind: 'advance'
        });
      });
    });

    entries.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    return { entries, overdueAmount, overdueSince };
  }

  function clientCurrencies(state, clientId, opts) {
    const statusFn = (opts && opts.statusFn) || (d => d.status);
    const { invoices, proformas } = clientDocs(state, clientId, statusFn);
    const found = new Set(invoices.map(currencyOf));
    proformas.forEach(pf => { if ((pf.payments || []).length) found.add(currencyOf(pf)); });
    return ['INR', 'AED'].filter(c => found.has(c));
  }

  function clientStatement(state, clientId, opts) {
    const o = opts || {};
    const currency = o.currency === 'AED' ? 'AED' : 'INR';
    const today = o.today || '';
    const { entries, overdueAmount, overdueSince } = buildEntries(state, clientId, currency, o.totalsFn, o.statusFn, today);
    let opening = 0;
    const rows = [];
    let charged = 0;
    let paid = 0;
    let adjusted = 0;
    let balance = 0;
    entries.forEach(e => {
      const credit = num(e.paid) + num(e.adjusted);
      if (o.from && e.date < o.from) { opening = round2(opening + e.charged - credit); balance = opening; return; }
      if (o.to && e.date > o.to) return;
      balance = round2(balance + e.charged - credit);
      charged = round2(charged + e.charged);
      paid = round2(paid + e.paid);
      adjusted = round2(adjusted + num(e.adjusted));
      rows.push({ ...e, balance });
    });
    return {
      currency, opening, rows,
      totals: { charged, paid, adjusted, balance: rows.length ? balance : opening },
      overdue: { amount: overdueAmount, since: overdueSince }
    };
  }

  function overview(state, opts) {
    const o = opts || {};
    const today = o.today || '';
    const clients = (state && state.clients) || [];
    const names = new Map(clients.map(c => [c.id, c.name || '']));
    const seen = new Map();
    // One pass: resolve each document's client once and group the documents by client.
    const byClient = new Map();
    const index = clientIndex(state);
    ((state && state.documents) || []).forEach(d => {
      const clientId = resolveClientId(state, d, index);
      if (!clientId) return;
      if (!byClient.has(clientId)) byClient.set(clientId, []);
      byClient.get(clientId).push(d);
      if (d.type !== 'Invoice' && d.type !== 'Proforma') return;
      const key = clientId + '|' + currencyOf(d);
      if (!seen.has(key)) seen.set(key, { clientId, currency: currencyOf(d), name: names.has(clientId) ? names.get(clientId) : ((d.client && d.client.name) || '') });
    });
    const rows = [];
    const totals = {};
    [...seen.values()].forEach(({ clientId, currency, name }) => {
      const { entries, overdueAmount } = buildEntries(state, clientId, currency, o.totalsFn, o.statusFn, today, byClient.get(clientId) || []);
      if (!entries.length) return;
      let invoiced = 0;
      let paid = 0;
      let adjusted = 0;
      let lastPayment = '';
      entries.forEach(e => {
        invoiced = round2(invoiced + e.charged);
        paid = round2(paid + e.paid);
        adjusted = round2(adjusted + num(e.adjusted));
        if (e.paid && e.date > lastPayment) lastPayment = e.date;
      });
      const row = { clientId, name, currency, invoiced, paid, adjusted, outstanding: round2(invoiced - paid - adjusted), overdue: overdueAmount, lastPayment };
      rows.push(row);
      const t = totals[currency] || (totals[currency] = { invoiced: 0, paid: 0, adjusted: 0, outstanding: 0, overdue: 0 });
      t.invoiced = round2(t.invoiced + row.invoiced);
      t.paid = round2(t.paid + row.paid);
      t.adjusted = round2(t.adjusted + row.adjusted);
      t.outstanding = round2(t.outstanding + row.outstanding);
      t.overdue = round2(t.overdue + row.overdue);
    });
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency));
    return { rows, totals };
  }

  // Statement balance text: a negative balance is money held for the client (credit).
  function balanceText(value, moneyFn) { return num(value) < -EPSILON ? moneyFn(-num(value)) + ' Cr' : moneyFn(Math.abs(num(value)) <= EPSILON ? 0 : value); }

  const api = { clientStatement, clientCurrencies, overview, balanceText, ADJUSTMENT_LABELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmLedger = api;
})(typeof window !== 'undefined' ? window : globalThis);
