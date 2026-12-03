'use strict';
// Vendor subscriptions (2026-12-03): pure rules, no DOM.
//
// A subscription is a cost paid to a vendor on a fixed schedule (Canva, Google
// Workspace, hosting). It reuses db.recurringExpenses records, so the existing
// Accounts "Recurring costs" list and forecast keep working. Each payment date
// creates a Pending vendor bill (BILL_AHEAD_DAYS early, so it shows as upcoming);
// paying it with "Mark paid" records the expense. Bill ids are fixed per period
// (sub-<id>-<YYYY-MM>) so two devices never create the same bill twice.
(function (root) {
  const STEP = { Monthly: 1, Quarterly: 3, Annual: 12 };
  const BILL_AHEAD_DAYS = 3;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad = n => String(n).padStart(2, '0');
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  function addDays(date, days) {
    const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + Number(days || 0)));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  const stepOf = s => STEP[s && s.frequency] || 1;
  // First payment date: startDate for subscriptions made here; nextDate for older recurring costs.
  const startOf = s => (isDate(s && s.startDate) ? s.startDate : isDate(s && s.nextDate) ? s.nextDate : '');

  function period(s, n) {
    const start = startOf(s);
    const y0 = +start.slice(0, 4), m0 = +start.slice(5, 7), day = +start.slice(8, 10);
    const total = (m0 - 1) + n * stepOf(s);
    const y = y0 + Math.floor(total / 12), m = (total % 12) + 1;
    const date = y + '-' + pad(m) + '-' + pad(Math.min(day, lastDay(y, m)));
    const label = stepOf(s) === 12 ? String(y) : stepOf(s) === 3 ? MONTHS[m - 1].slice(0, 3) + ' ' + y + ' quarter' : MONTHS[m - 1] + ' ' + y;
    return { index: n, key: y + '-' + pad(m), date, label };
  }

  const lengthOf = s => (s.payments == null || s.payments === '' ? Infinity : Number(s.payments));
  const billId = (s, key) => 'sub-' + s.id + '-' + key;
  // Subscriptions made before this feature have no status: treat them as active.
  const isActive = s => !s.status || s.status === 'active';

  function validate(s) {
    if (!s) return 'Missing subscription.';
    if (!String(s.name || '').trim()) return 'Give the subscription a name.';
    if (!String(s.vendor || '').trim()) return 'Add the vendor you pay.';
    if (!(Number(s.amount) > 0)) return 'Enter the amount you pay each time.';
    if (!STEP[s.frequency]) return 'Choose how often you pay.';
    if (!isDate(startOf(s))) return 'Choose the first payment date.';
    if (s.payments != null && s.payments !== '' && !(Number.isInteger(Number(s.payments)) && Number(s.payments) >= 1 && Number(s.payments) <= 240)) return 'Number of payments must be 1 to 240, or blank for until stopped.';
    return null;
  }

  // Periods whose bill should exist by `today` (payment date within BILL_AHEAD_DAYS) and does not yet.
  function duePeriods(s, today, existingIds) {
    if (!s || !isActive(s) || validate(s) || !isDate(today)) return [];
    const horizon = addDays(today, BILL_AHEAD_DAYS);
    const out = [];
    const count = lengthOf(s);
    for (let n = 0; n < count && n < 480; n++) {
      const p = period(s, n);
      if (p.date > horizon) break;
      if (s.stoppedOn && p.date > s.stoppedOn) break;
      if (!(s.generated && s.generated[p.key]) && !(existingIds && existingIds.has(billId(s, p.key)))) out.push(p);
    }
    return out;
  }

  function nextPeriod(s, today) {
    const count = lengthOf(s);
    for (let n = 0; n < count && n < 480; n++) {
      const p = period(s, n);
      if (s.stoppedOn && p.date > s.stoppedOn) return null;
      if (p.date >= today && !(s.generated && s.generated[p.key])) return p;
    }
    return null;
  }

  function progress(s, today) {
    const count = lengthOf(s);
    const values = Object.values(s.generated || {});
    const covered = values.length;
    const billed = values.filter(v => v !== 'skipped').length;
    const next = isActive(s) && isDate(startOf(s)) ? nextPeriod(s, today) : null;
    return {
      billed, total: count === Infinity ? null : count, finished: count !== Infinity && covered >= count, next,
      lastDate: count === Infinity || !isDate(startOf(s)) ? '' : period(s, count - 1).date
    };
  }

  // Cost per month, so monthly, quarterly and annual subscriptions can be compared.
  const monthlyCost = s => round2((Number(s.amount) || 0) / stepOf(s));

  function buildBill(s, p, nowIso) {
    return {
      id: billId(s, p.key),
      vendor: String(s.vendor).trim(),
      category: s.category || 'Software & subscriptions',
      amount: round2(s.amount),
      currency: s.currency === 'AED' ? 'AED' : 'INR',
      due: p.date,
      status: 'Pending',
      note: String(s.name).trim() + ' · ' + p.label + (s.note ? ' · ' + String(s.note).trim() : ''),
      autoSubscription: true,
      subscriptionId: s.id,
      subscriptionPeriod: p.key,
      created: nowIso || new Date().toISOString()
    };
  }

  const api = { period, duePeriods, nextPeriod, progress, buildBill, validate, monthlyCost, billId, addDays, STEP, BILL_AHEAD_DAYS, startOf, isActive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmSubscriptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
