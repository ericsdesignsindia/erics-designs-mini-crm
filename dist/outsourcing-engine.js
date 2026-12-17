'use strict';

/*
 * Outsourced services with commission: pure, side-effect-free engine.
 *
 * A document line is outsourced when item.outsourced = { provider, cost }.
 * Commission = client revenue (qty x rate less document discount) - provider cost.
 * Provider bills are created from Invoices only. By default a provider is owed the share
 * the client has paid (see syncProviderBills). A provider with advance terms
 * (state.providerTerms = [{ key, advancePercent }]) is owed advancePercent of its cost once the
 * client has paid anything, and the rest of a line's cost once that line is ticked delivered
 * (item.outsourced.delivered) and the client has paid the invoice in full.
 *
 * Bill kinds for one invoice + provider (sourceInvoiceId + providerKey):
 * - auto: autoOutsourced === true. The sync owns unpaid auto bills (edits/removes them).
 * - detached: an auto bill the owner edited by hand (autoOutsourced removed). Never
 *   edited or removed; its amount counts as already covered.
 * Paid auto bills and detached bills count as covered only in the invoice currency.
 */
(function (root) {
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = v => Number(v) || 0;
  const EPSILON = 0.009;
  const CATEGORY = 'Outsourced services';

  function providerKey(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function isOutsourced(item) {
    const o = item && item.outsourced;
    if (!o || typeof o !== 'object') return false;
    if (typeof o.provider !== 'string' || !o.provider.trim()) return false;
    return typeof o.cost === 'number' && Number.isFinite(o.cost) && o.cost >= 0;
  }

  // Same as totals(): num(qty), so a missing quantity is 0.
  const lineQty = item => num(item.qty);

  function documentCommission(doc) {
    const discount = num(doc && doc.discount);
    const lines = [];
    ((doc && doc.items) || []).forEach((item, index) => {
      if (!isOutsourced(item)) return;
      const revenue = round2(lineQty(item) * num(item.rate) * (1 - discount / 100));
      const cost = round2(item.outsourced.cost);
      lines.push({ index, name: item.name || '', provider: item.outsourced.provider.trim(), revenue, cost, commission: round2(revenue - cost) });
    });
    const sum = key => round2(lines.reduce((s, l) => s + l[key], 0));
    return { currency: (doc && doc.currency) || 'INR', lines, revenue: sum('revenue'), cost: sum('cost'), commission: sum('commission') };
  }

  function paidRatio(doc, totalsFn) {
    const { total, paid } = totalsFn(doc);
    if (!(num(total) > 0)) return 0;
    return Math.min(1, num(paid) / num(total));
  }

  function addDays(isoDate, days) {
    const [y, m, d] = String(isoDate).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  // Due = latest client payment date on the invoice + 7 days; today + 7 when no payment has a date.
  function dueDate(doc, today) {
    let latest = '';
    ((doc && doc.payments) || []).forEach(p => {
      const date = String((p && p.date) || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date > latest) latest = date;
    });
    return addDays(latest || today, 7);
  }

  // Provider keys of the outsourced lines, in line order: [{ key, vendor, cost }].
  function lineProviders(doc) {
    const out = [];
    const byKey = new Map();
    documentCommission(doc).lines.forEach(line => {
      const key = providerKey(line.provider);
      if (!key) return;
      let entry = byKey.get(key);
      if (!entry) { entry = { key, vendor: line.provider, cost: 0 }; byKey.set(key, entry); out.push(entry); }
      entry.cost += line.cost;
    });
    return out;
  }

  // Valid advance terms: Map providerKey -> advance percent (above 0, below 100).
  function advanceTerms(state) {
    const map = new Map();
    ((state && state.providerTerms) || []).forEach(t => {
      const pct = Number(t && t.advancePercent);
      if (t && t.key && Number.isFinite(pct) && pct > 0 && pct < 100) map.set(t.key, pct);
    });
    return map;
  }

  // Every provider named on a document line or a provider bill, with its advance terms, by name.
  function knownProviders(state) {
    const terms = advanceTerms(state);
    const byKey = new Map();
    const add = (name, key) => {
      const k = key || providerKey(name);
      if (k && !byKey.has(k)) byKey.set(k, { key: k, name: String(name || '').trim(), advancePercent: terms.has(k) ? terms.get(k) : null });
    };
    ((state && state.documents) || []).forEach(doc => documentCommission(doc).lines.forEach(line => add(line.provider)));
    ((state && state.vendorBills) || []).forEach(b => { if (b && b.category === CATEGORY) add(b.vendor, b.providerKey); });
    return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  // Target amount per provider for one invoice, in line order: [{ key, vendor, target }].
  function providerTargets(doc, totalsFn, terms) {
    if (!doc || doc.type !== 'Invoice' || doc.status === 'Draft' || doc.status === 'Cancelled') return [];
    const ratio = paidRatio(doc, totalsFn);
    const paidInFull = ratio >= 1 - 1e-9;
    return lineProviders(doc).map(p => {
      const advance = terms && terms.get(p.key);
      if (!advance) return { key: p.key, vendor: p.vendor, target: round2(p.cost * ratio) };
      let target = 0;
      documentCommission(doc).lines.forEach(line => {
        if (providerKey(line.provider) !== p.key) return;
        const delivered = !!(doc.items[line.index].outsourced || {}).delivered;
        if (ratio > 0) target += line.cost * advance / 100;
        if (delivered && paidInFull) target += line.cost * (1 - advance / 100);
      });
      return { key: p.key, vendor: p.vendor, target: round2(target) };
    });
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
  const isLinked = b => !!(b && b.sourceInvoiceId && b.providerKey);
  const isAuto = b => isLinked(b) && b.autoOutsourced === true;
  // A bill whose amount is settled from the sync's point of view: Paid auto, or detached.
  const isSettled = b => isLinked(b) && (b.autoOutsourced !== true || b.status === 'Paid');

  // Review flags for one invoice's provider bills (for the report and the editor).
  function reviewInvoiceBills(state, doc) {
    const result = { otherCurrency: false, providerChanged: false };
    if (!doc) return result;
    const currency = doc.currency || 'INR';
    const keys = new Set(lineProviders(doc).map(p => p.key));
    ((state && state.vendorBills) || []).forEach(b => {
      if (!isSettled(b) || b.sourceInvoiceId !== doc.id) return;
      if (billCurrency(b) !== currency) result.otherCurrency = true;
      if (!keys.has(b.providerKey)) result.providerChanged = true;
    });
    return result;
  }

  function syncProviderBills(state, { today, totalsFn }) {
    if (!Array.isArray(state.vendorBills)) state.vendorBills = [];
    const bills = state.vendorBills;
    const result = { created: [], updated: [], removed: [] };
    const docs = state.documents || [];
    const remove = bill => {
      const index = bills.indexOf(bill);
      if (index >= 0) bills.splice(index, 1);
      result.removed.push(bill);
    };

    // Every invoice that has a target or a linked bill, with the document that produced its targets.
    handOverProformaBills(state, b => b.category === CATEGORY || !!b.providerKey);
    const invoices = new Map();
    const terms = advanceTerms(state);
    docs.forEach(source => {
      const doc = billingView(source, docs);
      const targets = providerTargets(doc, totalsFn, terms);
      if (targets.length && !invoices.has(doc.id)) invoices.set(doc.id, { doc, targets });
    });
    bills.filter(isAuto).forEach(b => {
      if (!invoices.has(b.sourceInvoiceId)) invoices.set(b.sourceInvoiceId, { doc: null, targets: [] });
    });

    invoices.forEach(({ doc, targets }, invoiceId) => {
      const currency = (doc && doc.currency) || 'INR';
      const mine = bills.filter(b => isLinked(b) && b.sourceInvoiceId === invoiceId);
      const targetKeys = new Set(targets.map(t => t.key));

      // Covered = Paid auto + detached bills in the invoice currency. Bills under provider keys
      // that no longer have a target are orphaned: their credit goes to current providers in line order.
      const covered = new Map();
      let orphanCredit = 0;
      mine.filter(b => isSettled(b) && billCurrency(b) === currency).forEach(b => {
        if (targetKeys.has(b.providerKey)) covered.set(b.providerKey, round2((covered.get(b.providerKey) || 0) + num(b.amount)));
        else orphanCredit = round2(orphanCredit + num(b.amount));
      });
      targets.forEach(t => {
        const need = round2(t.target - (covered.get(t.key) || 0));
        if (need <= 0 || orphanCredit <= 0) return;
        const applied = Math.min(need, orphanCredit);
        covered.set(t.key, round2((covered.get(t.key) || 0) + applied));
        orphanCredit = round2(orphanCredit - applied);
      });

      const keys = targets.map(t => t.key);
      mine.filter(b => isAuto(b) && b.status !== 'Paid' && !targetKeys.has(b.providerKey)).forEach(b => {
        if (!keys.includes(b.providerKey)) keys.push(b.providerKey);
      });

      keys.forEach(key => {
        const target = targets.find(t => t.key === key);
        const opens = mine.filter(b => isAuto(b) && b.status !== 'Paid' && b.providerKey === key);
        opens.slice(1).forEach(remove); // duplicates: keep the first open bill only
        const open = opens[0];
        const remaining = round2((target ? target.target : 0) - (covered.get(key) || 0));
        if (remaining > EPSILON) {
          if (open) {
            const amountChanged = round2(open.amount) !== remaining;
            const currencyChanged = billCurrency(open) !== currency;
            if (target.vendor && open.vendor !== target.vendor) open.vendor = target.vendor;
            if (amountChanged || currencyChanged) {
              const from = open.amount;
              const fromCurrency = billCurrency(open);
              open.amount = remaining;
              open.currency = currency;
              if (amountChanged) open.due = dueDate(doc, today);
              result.updated.push({ bill: open, from, fromCurrency, to: remaining });
            }
          } else if (doc) {
            let n = 1;
            while (bills.some(b => b.id === `ob-${invoiceId}-${key}-${n}`)) n++;
            const bill = {
              id: `ob-${invoiceId}-${key}-${n}`,
              vendor: target.vendor,
              category: CATEGORY,
              amount: remaining,
              currency,
              due: dueDate(doc, today),
              status: 'Pending',
              note: `Outsourced services for ${(doc.client && doc.client.name) || ''} · ${doc.number || ''}`,
              autoOutsourced: true,
              sourceInvoiceId: invoiceId,
              sourceInvoiceNumber: doc.number || '',
              providerKey: key
            };
            bills.push(bill);
            result.created.push(bill);
          }
        } else if (open) {
          remove(open);
        }
      });
    });
    return result;
  }

  // Per provider and currency: total cost, paid and still due, from Outsourced services bills.
  function providerSummary(state) {
    const groups = new Map();
    ((state && state.vendorBills) || []).forEach(b => {
      if (!b || b.category !== CATEGORY) return;
      const currency = b.currency === 'AED' ? 'AED' : 'INR';
      const key = b.providerKey || providerKey(b.vendor);
      const id = key + '|' + currency;
      const stamp = String(b.created || b.updated || b.due || '');
      let g = groups.get(id);
      if (!g) { g = { provider: b.vendor || '', currency, cost: 0, paid: 0, stamp }; groups.set(id, g); }
      if (stamp >= g.stamp) { g.stamp = stamp; g.provider = b.vendor || g.provider; }
      g.cost = round2(g.cost + num(b.amount));
      if (b.status === 'Paid') g.paid = round2(g.paid + num(b.amount));
    });
    return [...groups.values()].map(g => ({ provider: g.provider, currency: g.currency, cost: g.cost, paid: g.paid, due: round2(g.cost - g.paid) }))
      .sort((a, b) => a.currency.localeCompare(b.currency) || a.provider.localeCompare(b.provider));
  }

  const api = { providerKey, isOutsourced, documentCommission, paidRatio, syncProviderBills, reviewInvoiceBills, providerSummary, advanceTerms, knownProviders };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmOutsourcing = api;
})(typeof window !== 'undefined' ? window : globalThis);
