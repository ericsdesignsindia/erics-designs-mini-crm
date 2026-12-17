'use strict';

/*
 * Referral commission: pure, side-effect-free engine.
 *
 * An invoice carries doc.referral = { partnerId, kind, type: 'percent'|'fixed', value }.
 * Full commission: percent of (subtotal - discount, before tax), percent of the provider cost of the
 * outsourced lines ('cost'), or the fixed value.
 * Owed so far = full x min(1, paid / total): nothing is owed before the client pays.
 * Commission bills live in state.vendorBills with category 'Referral commission':
 * - auto: autoReferral === true. The sync owns the open (unpaid) auto bill of each invoice.
 * - detached: a commission bill for the invoice without autoReferral (edited by hand).
 * Paid auto bills and detached bills in the invoice currency count as already covered.
 * Bills never set providerKey, so the Outsourced services code ignores them.
 */
(function (root) {
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = v => Number(v) || 0;
  const EPSILON = 0.009;
  const CATEGORY = 'Referral commission';

  function validReferral(ref) {
    if (!ref || typeof ref !== 'object') return false;
    if (typeof ref.partnerId !== 'string' || !ref.partnerId.trim()) return false;
    const value = ref.value;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false;
    if (ref.type === 'percent' || ref.type === 'cost') return value <= 100;
    return ref.type === 'fixed';
  }

  const countedInvoice = doc => !!doc && doc.type === 'Invoice' && doc.status !== 'Draft' && doc.status !== 'Cancelled';

  // The quotation an invoice came from (through proformas), following sourceId/rootId links.
  function rootQuotation(doc, docs) {
    if (!Array.isArray(docs)) return null;
    let current = doc;
    for (let step = 0; step < 6 && current; step++) {
      const id = current.rootId || current.sourceId;
      if (!id || id === current.id) return null;
      const parent = docs.find(d => d && d.id === id);
      if (!parent) return null;
      if (parent.type === 'Quotation') return parent;
      current = parent;
    }
    return null;
  }

  // Lines can be left out of the commission (item.referralSkip = true, set by the untick in the panel).
  const counts = item => !!item && item.referralSkip !== true;
  const lineAmount = (doc, item) => round2(doc.type === 'Proforma' && item.proformaAmount != null ? num(item.proformaAmount) : num(item.qty) * num(item.rate));

  // Provider cost of the ticked outsourced lines (item.outsourced = { provider, cost }, as set in the
  // Outsourced services panel). Lines that are not outsourced add nothing.
  function providerCost(doc) {
    return round2(((doc && doc.items) || []).filter(counts).reduce((s, item) => {
      const o = item.outsourced;
      const ok = o && typeof o.provider === 'string' && o.provider.trim() && Number.isFinite(Number(o.cost)) && Number(o.cost) >= 0 && o.cost !== null && o.cost !== '';
      return s + (ok ? num(o.cost) : 0);
    }, 0));
  }

  // Commission base before tax: whole invoice after discount when every line counts,
  // otherwise only the ticked lines after the same discount.
  function netOf(doc, totalsFn) {
    const items = (doc && doc.items) || [];
    if (items.every(counts)) { const t = totalsFn(doc); return round2(num(t.subtotal) - num(t.discount)); }
    const sub = round2(items.filter(counts).reduce((s, item) => s + lineAmount(doc, item), 0));
    return round2(sub * (1 - num(doc.discount) / 100));
  }

  // docs (optional): all documents. With them, a fixed deal on an invoice made from a quotation is
  // split by the invoice's share of the quotation (before tax), so split invoices never pay it twice.
  function invoiceCommission(doc, totalsFn, docs) {
    if (!countedInvoice(doc) || !validReferral(doc.referral)) return null;
    const t = totalsFn(doc);
    const ref = doc.referral;
    let base = ref.type === 'percent' ? netOf(doc, totalsFn) : ref.type === 'cost' ? providerCost(doc) : round2(ref.value);
    if (ref.type === 'fixed') {
      const quote = rootQuotation(doc, docs);
      const quoteNet = quote ? netOf(quote, totalsFn) : 0;
      if (quoteNet > 0) base = round2(ref.value * Math.min(1, Math.max(0, netOf(doc, totalsFn) / quoteNet)));
      else if (!((doc.items || []).some(counts))) base = 0;
    }
    const full = ref.type === 'fixed' ? base : round2(base * ref.value / 100);
    const ratio = num(t.total) > 0 ? Math.min(1, Math.max(0, num(t.paid) / num(t.total))) : 0;
    return { currency: doc.currency || 'INR', base, full, ratio, earned: round2(full * ratio) };
  }

  function addDays(isoDate, days) {
    const [y, m, d] = String(isoDate).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  // Latest client payment date on the invoice + 7 days; today + 7 when no payment has a date.
  function dueDate(doc, today) {
    let latest = '';
    ((doc && doc.payments) || []).forEach(p => {
      const date = String((p && p.date) || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date > latest) latest = date;
    });
    return addDays(latest || today, 7);
  }

  // ---- Proforma advances (same helper in outsourcing-engine.js and referral-engine.js) ----
  // A saved proforma with an advance bills on its own until a sent final invoice is made from it.
  // It bills on the full deal value (qty x rate, never its proformaAmount lines), so a 50% proforma
  // paid in full counts as half paid. Once that invoice is sent, the proforma's bills move onto it
  // (sourceInvoiceId), where they count as covered: nothing is raised twice.
  function finalInvoiceFor(proforma, docs) {
    return (docs || []).find(d => d && d.type === 'Invoice' && d.status !== 'Draft' && d.status !== 'Cancelled'
      && (d.sourceProformaId === proforma.id || d.sourceId === proforma.id || (d.payments || []).some(p => p && p.sourceProformaId === proforma.id))) || null;
  }
  function billingView(doc, docs) {
    if (!doc || doc.type !== 'Proforma' || doc.status === 'Draft' || doc.status === 'Cancelled') return doc;
    if (!((doc.payments || []).some(p => p && Number(p.amount) > 0)) || finalInvoiceFor(doc, docs)) return null;
    return { ...doc, type: 'Invoice', items: (doc.items || []).map(item => { const copy = { ...item }; delete copy.proformaAmount; return copy; }) };
  }
  function handOverProformaBills(state, isMine) {
    const docs = (state && state.documents) || [];
    ((state && state.vendorBills) || []).forEach(b => {
      if (!b || !isMine(b) || !b.sourceInvoiceId) return;
      const proforma = docs.find(d => d && d.id === b.sourceInvoiceId && d.type === 'Proforma');
      const invoice = proforma && finalInvoiceFor(proforma, docs);
      if (!invoice) return;
      if (b.note && proforma.number && invoice.number) b.note = String(b.note).split(proforma.number).join(invoice.number);
      b.sourceInvoiceId = invoice.id;
      b.sourceInvoiceNumber = invoice.number || '';
    });
  }

  const billCurrency = b => b.currency || 'INR';
  const isCommissionFor = (b, invoiceId) => !!b && b.category === CATEGORY && b.sourceInvoiceId === invoiceId;
  const isAuto = b => b.autoReferral === true;
  const isSettled = b => !isAuto(b) || b.status === 'Paid';

  function syncCommissionBills(state, { today, totalsFn }) {
    if (!Array.isArray(state.vendorBills)) state.vendorBills = [];
    const bills = state.vendorBills;
    const partners = Array.isArray(state.referralPartners) ? state.referralPartners : [];
    const result = { created: [], updated: [], removed: [] };
    const remove = bill => {
      const index = bills.indexOf(bill);
      if (index >= 0) bills.splice(index, 1);
      result.removed.push(bill);
    };

    // Every invoice with a target, plus every invoice that still has an open auto bill.
    handOverProformaBills(state, b => b.category === CATEGORY);
    const invoices = new Map();
    (state.documents || []).forEach(source => {
      const doc = billingView(source, state.documents);
      const commission = invoiceCommission(doc, totalsFn, state.documents);
      const partner = commission && partners.find(p => p && p.id === doc.referral.partnerId);
      if (commission && partner && !invoices.has(doc.id)) invoices.set(doc.id, { doc, commission, partner });
    });
    bills.filter(b => b && b.category === CATEGORY && isAuto(b) && b.status !== 'Paid').forEach(b => {
      if (!invoices.has(b.sourceInvoiceId)) invoices.set(b.sourceInvoiceId, { doc: null, commission: null, partner: null });
    });

    invoices.forEach(({ doc, commission, partner }, invoiceId) => {
      const currency = commission ? commission.currency : 'INR';
      const mine = bills.filter(b => isCommissionFor(b, invoiceId));
      const covered = round2(mine.filter(b => isSettled(b) && billCurrency(b) === currency).reduce((s, b) => s + num(b.amount), 0));
      // Commission already settled in another currency (the invoice currency was changed later):
      // raise nothing new, so the partner is never paid twice. The page and panel flag it for a check.
      const otherCurrency = mine.some(b => isSettled(b) && billCurrency(b) !== currency);
      const opens = mine.filter(b => isAuto(b) && b.status !== 'Paid');
      opens.slice(1).forEach(remove); // duplicates: keep the first open bill only
      const open = opens[0];
      const remaining = commission && !otherCurrency ? round2(commission.earned - covered) : 0;
      if (remaining > EPSILON) {
        if (open) {
          const amountChanged = round2(open.amount) !== remaining;
          const currencyChanged = billCurrency(open) !== currency;
          if (open.vendor !== partner.name) open.vendor = partner.name;
          if (open.partnerId !== partner.id) open.partnerId = partner.id;
          if (amountChanged || currencyChanged) {
            const from = open.amount;
            const fromCurrency = billCurrency(open);
            open.amount = remaining;
            open.currency = currency;
            if (amountChanged) open.due = dueDate(doc, today);
            result.updated.push({ bill: open, from, fromCurrency, to: remaining });
          }
        } else {
          let n = 1;
          while (bills.some(b => b && b.id === `rc-${invoiceId}-${n}`)) n++;
          const bill = {
            id: `rc-${invoiceId}-${n}`,
            vendor: partner.name,
            category: CATEGORY,
            amount: remaining,
            currency,
            due: dueDate(doc, today),
            status: 'Pending',
            note: `Referral commission for ${(doc.client && doc.client.name) || ''} · ${doc.number || ''}`,
            autoReferral: true,
            sourceInvoiceId: invoiceId,
            sourceInvoiceNumber: doc.number || '',
            partnerId: partner.id
          };
          bills.push(bill);
          result.created.push(bill);
        }
      } else if (open) {
        remove(open);
      }
    });
    return result;
  }

  // Review flag for one invoice: commission settled in a currency other than the invoice's.
  function reviewInvoice(state, doc) {
    const currency = (doc && doc.currency) || 'INR';
    const otherCurrency = !!doc && ((state && state.vendorBills) || []).some(b => isCommissionFor(b, doc.id) && isSettled(b) && billCurrency(b) !== currency);
    return { otherCurrency };
  }

  // Per partner and currency: commission earned (bills raised), paid and still due.
  function partnerSummary(state) {
    const partners = (state && Array.isArray(state.referralPartners)) ? state.referralPartners : [];
    const groups = new Map();
    ((state && state.vendorBills) || []).forEach(b => {
      if (!b || b.category !== CATEGORY) return;
      const currency = b.currency === 'AED' ? 'AED' : 'INR';
      const partnerId = b.partnerId || '';
      const id = (partnerId || String(b.vendor || '').toLowerCase()) + '|' + currency;
      let g = groups.get(id);
      if (!g) {
        const current = partners.find(p => p && p.id === partnerId);
        g = { partnerId, partner: (current && current.name) || b.vendor || '', currency, earned: 0, paid: 0 };
        groups.set(id, g);
      }
      g.earned = round2(g.earned + num(b.amount));
      if (b.status === 'Paid') g.paid = round2(g.paid + num(b.amount));
    });
    return [...groups.values()].map(g => ({ ...g, due: round2(g.earned - g.paid) }))
      .sort((a, b) => a.currency.localeCompare(b.currency) || a.partner.localeCompare(b.partner));
  }

  const api = { CATEGORY, validReferral, invoiceCommission, syncCommissionBills, reviewInvoice, partnerSummary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmReferral = api;
})(typeof window !== 'undefined' ? window : globalThis);
