'use strict';
// Vendor directory (2026-12-17): pure rules, no DOM.
//
// A vendor is anyone the studio pays: outsourced service providers, suppliers and subscriptions.
// The directory merges saved records (db.vendors) with every vendor name already in the data
// (outsourced lines, vendor bills, subscriptions), so nothing has to be retyped. A saved record
// holds details and a list of keys; a rename adds the new name's key, so bills and lines under
// either name still match. Referral-commission bills are partners, not vendors, and are left out.
// Spec: docs/superpowers/specs/2026-12-17-vendor-directory-design.md
(function (root) {
  const PARTNER_CATEGORY = 'Referral commission';
  const PROVIDER_CATEGORY = 'Outsourced services';
  const SUBSCRIPTION_CATEGORY = 'Software & subscriptions';
  const TYPES = ['Service provider', 'Supplier', 'Subscription'];
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const cur = c => (c === 'AED' ? 'AED' : 'INR');

  // Same key as the outsourcing engine's providerKey, so terms and provider bills line up.
  function vendorKey(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function keysAfterRename(keys, newName) {
    const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
    const key = vendorKey(newName);
    return key && !list.includes(key) ? list.concat(key) : list;
  }

  const outsourcedLines = doc => ((doc && doc.items) || []).filter(item => {
    const o = item && item.outsourced;
    return o && typeof o.provider === 'string' && o.provider.trim();
  });
  const isVendorBill = b => !!b && b.category !== PARTNER_CATEGORY && String(b.vendor || '').trim();
  const billKey = b => b.providerKey || vendorKey(b.vendor);

  // One entry per vendor: saved records first claim their keys, then every name found in the data.
  function collect(state) {
    const s = state || {};
    const byKey = new Map(); // key -> entry
    const entries = [];
    (Array.isArray(s.vendors) ? s.vendors : []).forEach(record => {
      if (!record || !String(record.name || '').trim()) return;
      const keys = keysAfterRename(record.keys, record.name);
      const entry = { record, name: String(record.name).trim(), keys, seenType: '' };
      entries.push(entry);
      keys.forEach(k => { if (!byKey.has(k)) byKey.set(k, entry); });
    });
    const see = (name, type) => {
      const clean = String(name || '').trim();
      const key = vendorKey(clean);
      if (!key) return;
      let entry = byKey.get(key);
      if (!entry) {
        entry = { record: null, name: clean, keys: [key], seenType: '' };
        entries.push(entry);
        byKey.set(key, entry);
      }
      // Service provider wins over Subscription, which wins over Supplier.
      if (!entry.seenType || TYPES.indexOf(type) < TYPES.indexOf(entry.seenType)) entry.seenType = type;
    };
    (s.documents || []).forEach(doc => {
      if (!doc || doc.status === 'Cancelled') return;
      outsourcedLines(doc).forEach(item => see(item.outsourced.provider, 'Service provider'));
    });
    (s.vendorBills || []).forEach(b => {
      if (!isVendorBill(b)) return;
      const type = b.category === PROVIDER_CATEGORY || b.providerKey ? 'Service provider'
        : b.category === SUBSCRIPTION_CATEGORY ? 'Subscription' : 'Supplier';
      const key = billKey(b);
      if (byKey.has(key)) see(byKey.get(key).name, type); else see(b.vendor, type);
    });
    (s.recurringExpenses || []).forEach(r => { if (r && String(r.vendor || '').trim()) see(r.vendor, 'Subscription'); });
    return { entries, byKey };
  }

  function termsFor(state, keys) {
    const terms = (state && state.providerTerms) || [];
    for (const k of keys) {
      const t = terms.find(x => x && x.key === k);
      const pct = Number(t && t.advancePercent);
      if (t && Number.isFinite(pct) && pct > 0 && pct < 100) return pct;
    }
    return null;
  }

  function billsOf(state, keys) {
    return ((state && state.vendorBills) || []).filter(b => isVendorBill(b) && keys.includes(billKey(b)));
  }

  function jobsOf(state, keys) {
    const jobs = [];
    ((state && state.documents) || []).forEach(doc => {
      if (!doc || doc.status === 'Cancelled') return;
      const mine = outsourcedLines(doc).filter(item => keys.includes(vendorKey(item.outsourced.provider)));
      if (!mine.length) return;
      jobs.push({
        id: doc.id,
        number: doc.number || '',
        type: doc.type || '',
        client: (doc.client && doc.client.name) || '',
        date: doc.date || '',
        currency: cur(doc.currency),
        cost: round2(mine.reduce((sum, item) => sum + num(item.outsourced.cost), 0)),
        services: mine.map(item => String(item.name || '').trim()).filter(Boolean)
      });
    });
    return jobs.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  function totalsOf(bills) {
    const map = new Map();
    bills.forEach(b => {
      const c = cur(b.currency);
      const t = map.get(c) || { currency: c, owed: 0, paid: 0, due: 0 };
      t.owed = round2(t.owed + num(b.amount));
      if (b.status === 'Paid') t.paid = round2(t.paid + num(b.amount));
      t.due = round2(t.owed - t.paid);
      map.set(c, t);
    });
    return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  }

  function shape(state, entry) {
    const r = entry.record || {};
    const bills = billsOf(state, entry.keys);
    const jobs = jobsOf(state, entry.keys);
    return {
      id: r.id || '',
      key: entry.keys[0],
      keys: entry.keys.slice(),
      name: entry.name,
      saved: !!entry.record,
      type: TYPES.includes(r.type) ? r.type : (entry.seenType || 'Supplier'),
      contact: r.contact || '', phone: r.phone || '', email: r.email || '', gstin: r.gstin || '',
      bank: r.bank || '', upi: r.upi || '', note: r.note || '',
      advancePercent: termsFor(state, entry.keys),
      totals: totalsOf(bills),
      billCount: bills.length,
      jobCount: jobs.length,
      canDelete: !!entry.record && !bills.length && !jobs.length
    };
  }

  function directory(state) {
    return collect(state).entries.map(entry => shape(state, entry)).sort((a, b) => a.name.localeCompare(b.name));
  }

  // One vendor by any of its keys: details plus jobs and bills.
  function detail(state, key) {
    const entry = collect(state).byKey.get(key);
    if (!entry) return null;
    const bills = billsOf(state, entry.keys).slice().sort((a, b) => String(a.due || a.paidDate || '').localeCompare(String(b.due || b.paidDate || '')));
    return {
      ...shape(state, entry),
      jobs: jobsOf(state, entry.keys),
      openBills: bills.filter(b => b.status !== 'Paid'),
      paidBills: bills.filter(b => b.status === 'Paid').sort((a, b) => String(b.paidDate || '').localeCompare(String(a.paidDate || '')))
    };
  }

  function names(state) {
    return [...new Set(directory(state).map(v => v.name))].sort((a, b) => a.localeCompare(b));
  }

  const api = { TYPES, vendorKey, keysAfterRename, directory, detail, names };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.crmVendors = api;
})(typeof window !== 'undefined' ? window : null);
