'use strict';
// Monthly retainers (2026-12-02): pure rules, no DOM.
//
// A retainer bills a client the same amount every month, in advance: the invoice
// dated 1 Dec charges for "December 2026". It starts on startDate and bills on
// that day of each month (the 31st becomes the last day of shorter months). It
// runs for `months` invoices, or until stopped when `months` is empty.
// Each month's invoice has a fixed id (ret-<retainerId>-<YYYY-MM>) so two devices
// can never create the same month twice.
(function (root) {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad = n => String(n).padStart(2, '0');
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12

  function addDays(date, days) {
    const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + Number(days || 0)));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  // The n-th billing period (0 = first) of a retainer.
  function period(retainer, n) {
    const y0 = +retainer.startDate.slice(0, 4), m0 = +retainer.startDate.slice(5, 7), day = +retainer.startDate.slice(8, 10);
    const total = (m0 - 1) + n;
    const y = y0 + Math.floor(total / 12), m = (total % 12) + 1;
    const date = y + '-' + pad(m) + '-' + pad(Math.min(day, lastDay(y, m)));
    const nextTotal = total + 1, ny = y0 + Math.floor(nextTotal / 12), nm = (nextTotal % 12) + 1;
    const nextDate = ny + '-' + pad(nm) + '-' + pad(Math.min(day, lastDay(ny, nm)));
    // Service period runs from the billing date to the day before the next one.
    return { index: n, key: y + '-' + pad(m), date, periodStart: date, periodEnd: addDays(nextDate, -1), label: MONTHS[m - 1] + ' ' + y };
  }

  const monthlyTotal = r => round2((r.items || []).reduce((s, it) => s + (Number(it.amount) || 0), 0));
  const invoiceId = (retainer, key) => 'ret-' + retainer.id + '-' + key;

  // Is this retainer set up well enough to bill?
  function validate(r) {
    if (!r || !r.clientId) return 'Choose a client.';
    if (!isDate(r.startDate)) return 'Choose the first billing date.';
    if (!(r.items || []).some(it => String(it.name || '').trim() && Number(it.amount) > 0)) return 'Add at least one service with a monthly amount.';
    if (r.months != null && r.months !== '' && !(Number.isInteger(Number(r.months)) && Number(r.months) >= 1 && Number(r.months) <= 120)) return 'Duration must be 1 to 120 months, or blank for until stopped.';
    if (!(Number(r.dueDays) >= 0 && Number(r.dueDays) <= 120)) return 'Payment terms must be 0 to 120 days.';
    if (!(Number(r.tax) >= 0 && Number(r.tax) <= 100)) return 'Tax must be 0 to 100%.';
    return null;
  }

  const lengthOf = r => (r.months == null || r.months === '' ? Infinity : Number(r.months));

  // Periods whose billing date is on or before `today` and that have no invoice yet.
  // `existingIds` is a Set of document ids already in the workspace.
  function duePeriods(retainer, today, existingIds) {
    if (!retainer || retainer.status !== 'active' || !isDate(retainer.startDate) || !isDate(today)) return [];
    const out = [];
    const count = lengthOf(retainer);
    for (let n = 0; n < count && n < 240; n++) {
      const p = period(retainer, n);
      if (p.date > today) break;
      if (retainer.stoppedOn && p.date > retainer.stoppedOn) break;
      const generated = retainer.generated && retainer.generated[p.key];
      if (!generated && !(existingIds && existingIds.has(invoiceId(retainer, p.key)))) out.push(p);
    }
    return out;
  }

  // Next billing period after today, or null when the retainer has finished.
  function nextPeriod(retainer, today) {
    if (!retainer || !isDate(retainer.startDate)) return null;
    const count = lengthOf(retainer);
    for (let n = 0; n < count && n < 240; n++) {
      const p = period(retainer, n);
      if (retainer.stoppedOn && p.date > retainer.stoppedOn) return null;
      if (p.date > today) return p;
    }
    return null;
  }

  function progress(retainer, today) {
    const count = lengthOf(retainer);
    const values = Object.values(retainer.generated || {});
    // Months skipped while paused use up the duration but were never invoiced.
    const covered = values.length;
    const billed = values.filter(v => v !== 'skipped').length;
    const next = retainer.status === 'active' ? nextPeriod(retainer, today) : null;
    const finished = count !== Infinity && covered >= count;
    return { billed, total: count === Infinity ? null : count, remaining: count === Infinity ? null : Math.max(0, count - covered), next, finished, endDate: count === Infinity ? '' : period(retainer, count - 1).periodEnd };
  }

  // Build one month's invoice. `ctx` = { number, client, settings, nowIso }.
  function buildInvoice(retainer, p, ctx) {
    const client = ctx.client || {};
    const settings = ctx.settings || {};
    const fmtDate = d => +d.slice(8, 10) + ' ' + MONTHS[+d.slice(5, 7) - 1].slice(0, 3) + ' ' + d.slice(0, 4);
    return {
      id: invoiceId(retainer, p.key),
      type: 'Invoice',
      number: ctx.number,
      date: p.date,
      due: addDays(p.date, Number(retainer.dueDays) || 0),
      status: 'Sent',
      project: (retainer.title ? retainer.title + ' · ' : '') + 'Retainer for ' + p.label,
      client: { id: client.id, name: client.name || '', contact: client.contact || '', email: client.email || '', phone: client.phone || '', address: client.address || '', gstin: client.gstin || '' },
      clientId: client.id,
      items: (retainer.items || []).filter(it => String(it.name || '').trim() && Number(it.amount) > 0).map(it => ({
        name: String(it.name).trim(),
        description: [String(it.description || '').trim(), 'Monthly retainer · ' + fmtDate(p.periodStart) + ' to ' + fmtDate(p.periodEnd)].filter(Boolean).join('\n'),
        qty: 1, rate: round2(it.amount), rateText: ''
      })),
      discount: 0,
      tax: Number(retainer.tax) || 0,
      payments: [],
      currency: retainer.currency === 'AED' ? 'AED' : 'INR',
      terms: retainer.terms || settings.invoiceTerms || '',
      business: JSON.parse(JSON.stringify(settings)),
      retainerId: retainer.id,
      retainerPeriod: p.key,
      updated: ctx.nowIso || new Date().toISOString()
    };
  }

  const api = { period, duePeriods, nextPeriod, progress, buildInvoice, validate, monthlyTotal, invoiceId, addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmRetainers = api;
})(typeof window !== 'undefined' ? window : globalThis);
