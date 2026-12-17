'use strict';

/*
 * Referral commission: editor panel, bill sync on save, and the Commissions page.
 *
 * Rules live in referral-engine.js (window.crmReferral). This file only wires them in:
 * - an internal "Referral commission" panel under the invoice editor (never on the PDF,
 *   Word file, WhatsApp text or client portal);
 * - persist() runs syncCommissionBills first, so bills land in the same save;
 * - editing an automatic commission bill by hand detaches it (same as provider bills);
 * - a Commissions view: partners, partner summary, open bills, invoices with commission.
 * Partners: db.referralPartners. Invoice link: doc.referral. Client defaults: db.referralDefaults
 * ({ id, client: lower-case client name, partnerId, kind, type, value }), written only when the
 * user ticks "Save as this client's default" and the invoice is saved. Never stored on doc.client,
 * so reopening an old invoice can never bring back an old default.
 */
(function () {
  if (window.__referralInstalled) return;
  const engine = window.crmReferral;
  if (!engine || typeof engine.syncCommissionBills !== 'function') {
    console.error('Referral commission disabled: crmReferral engine is missing.');
    return;
  }
  window.__referralInstalled = true;
  const VIEW = 'Commissions';
  // Quotations and proformas carry the link: every conversion copies the document, so the invoice gets it.
  const PANEL_TYPES = ['Quotation', 'Proforma', 'Invoice'];
  const CATEGORY = engine.CATEGORY;
  const guarded = fn => function () {
    try { return fn.apply(this, arguments); } catch (error) { console.error('Referral commission error', error); }
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

  if (typeof financeCategories !== 'undefined' && Array.isArray(financeCategories) && !financeCategories.includes(CATEGORY)) {
    financeCategories.push(CATEGORY);
  }

  function money(value, currency) {
    const n = Number(value) || 0;
    const text = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : ''}${currency === 'AED' ? 'AED ' : '₹'}${text}`;
  }

  const partners = () => (typeof db !== 'undefined' && db && Array.isArray(db.referralPartners) ? db.referralPartners : []);
  const partnerById = id => partners().find(p => p && p.id === id) || null;
  const dealText = (type, value, currency) => (type === 'fixed' ? `${money(value, currency)} fixed`
    : type === 'cost' ? `${Number(value) || 0}% of provider cost` : `${Number(value) || 0}% of invoice`);
  const readType = value => (value === 'fixed' || value === 'cost' ? value : 'percent');
  const typeOptions = selected => [['percent', '% of invoice before tax'], ['cost', '% of provider cost'], ['fixed', 'Fixed amount']]
    .map(([value, label]) => `<option value="${value}"${readType(selected) === value ? ' selected' : ''}>${label}</option>`).join('');
  const outsourcedCost = item => {
    const o = item && item.outsourced;
    return o && typeof o.provider === 'string' && o.provider.trim() && o.cost !== null && o.cost !== '' && Number.isFinite(Number(o.cost)) && Number(o.cost) >= 0 ? Number(o.cost) : null;
  };
  // Reason for a referral: a "% of provider cost" deal pays for a vendor introduction, so picking a
  // partner with that deal, or switching the deal to it, sets "Introduced a vendor". Otherwise the
  // reason the user chose stays.
  function reasonFor(previous, type, typeChanged) {
    if (type === 'cost' && (typeChanged || !previous)) return 'vendor';
    return previous === 'vendor' ? 'vendor' : 'client';
  }
  const kindText = kind => (kind === 'vendor' ? 'Introduced a vendor' : 'Brought the client');

  function currentInvoice() {
    return typeof draft !== 'undefined' && draft && PANEL_TYPES.includes(draft.type) && Array.isArray(draft.items) ? draft : null;
  }

  const clientKey = doc => String((doc && doc.client && doc.client.name) || '').trim().toLowerCase();
  const defaults = () => (typeof db !== 'undefined' && db && Array.isArray(db.referralDefaults) ? db.referralDefaults : []);
  const clientDefault = doc => { const key = clientKey(doc); return key ? defaults().find(d => d && d.client === key) || null : null; };

  // ---- Editor panel ----
  const handled = new Set(); // draft ids whose client default was applied or whose panel was edited
  const pendingDefault = new Set(); // draft ids ticked "Save as this client's default"; applied when saved

  function markDefault(doc, on) {
    if (!doc || !doc.id) return;
    if (on) pendingDefault.add(doc.id); else pendingDefault.delete(doc.id);
  }

  // On save: the saved copy of each ticked invoice becomes its client's default.
  function applyPendingDefaults() {
    if (!pendingDefault.size || typeof db === 'undefined' || !db) return;
    const docs = Array.isArray(db.documents) ? db.documents : [];
    [...pendingDefault].forEach(id => {
      const doc = docs.find(d => d && d.id === id);
      if (!doc) return; // not saved yet
      pendingDefault.delete(id);
      const key = clientKey(doc);
      if (!key || !engine.validReferral(doc.referral)) return;
      if (!Array.isArray(db.referralDefaults)) db.referralDefaults = [];
      const ref = doc.referral;
      const entry = { client: key, partnerId: ref.partnerId, kind: ref.kind === 'vendor' ? 'vendor' : 'client', type: ref.type, value: ref.value };
      const at = db.referralDefaults.findIndex(d => d && d.client === key);
      if (at >= 0) db.referralDefaults.splice(at, 1, { ...db.referralDefaults[at], ...entry });
      else db.referralDefaults.push({ id: typeof uid === 'function' ? uid() : 'rd-' + Date.now(), ...entry });
    });
  }

  function applyClientDefault(doc) {
    if (doc.referral || handled.has(doc.id)) return;
    const saved = typeof db !== 'undefined' && db && Array.isArray(db.documents) && db.documents.some(d => d && d.id === doc.id);
    if (saved) return;
    const ref = clientDefault(doc);
    if (!engine.validReferral(ref) || !partnerById(ref.partnerId)) return;
    doc.referral = { partnerId: ref.partnerId, kind: ref.kind === 'vendor' ? 'vendor' : 'client', type: ref.type, value: ref.value };
    handled.add(doc.id);
  }

  // " on 3 of 5 services" when some services are unticked.
  function linesNote(doc) {
    const items = doc.items || [];
    const ticked = items.filter(item => item && item.referralSkip !== true).length;
    return ticked === items.length ? '' : ` on ${ticked} of ${items.length} services`;
  }

  function linesHtml(doc) {
    const items = doc.items || [];
    if (items.length < 2) return '';
    const rows = items.map((item, index) => {
      const name = String((item && item.name) || '').trim() || `Line ${index + 1}`;
      const amount = Number(item && item.qty) * Number(item && item.rate) || 0;
      const cost = outsourcedCost(item);
      const figure = doc.referral && doc.referral.type === 'cost'
        ? (cost === null ? 'Not outsourced' : `Cost ${money(cost, doc.currency)}`)
        : money(amount, doc.currency);
      return `<label class="outsourcing-check referral-line"><input type="checkbox" data-rc-line="${index}" ${item && item.referralSkip === true ? '' : 'checked'} aria-label="Commission on ${esc(name)}"><span>${esc(name)}</span><small>${esc(figure)}</small></label>`;
    }).join('');
    return `<div class="referral-lines"><p class="sub">Commission on these services (untick the ones it does not apply to):</p>${rows}</div>`;
  }

  function summaryText(doc) {
    const ref = doc.referral;
    if (!ref) return 'No referral commission on this invoice.';
    if (!engine.validReferral(ref)) return 'Enter a valid commission (a % up to 100, or a fixed amount above zero).';
    if (!partnerById(ref.partnerId)) return 'This partner was deleted. Pick another partner.';
    const allDocs = (typeof db !== 'undefined' && db && db.documents) || [];
    const preview = engine.invoiceCommission({ ...doc, type: 'Invoice', status: 'Sent', payments: [] }, totals, doc.type === 'Invoice' ? allDocs : null);
    if (doc.type !== 'Invoice') {
      return `Commission ${money(preview.full, preview.currency)}${linesNote(doc)} on this ${doc.type === 'Proforma' ? 'proforma' : 'quotation'} · carries to the invoice made from it, owed only as the client pays`;
    }
    const counted = engine.invoiceCommission(doc, totals, allDocs);
    const owed = counted ? counted.earned : 0;
    const warn = engine.reviewInvoice(db, doc).otherCurrency ? ' · Commission was paid in another currency: check before paying more' : '';
    return `Commission ${money(preview.full, preview.currency)}${linesNote(doc)} · owed so far ${money(owed, preview.currency)} (follows client payments)${warn}`;
  }

  function panelHtml(doc) {
    const ref = doc.referral || {};
    const list = partners();
    const saved = clientDefault(doc);
    const savedPartner = saved && partnerById(saved.partnerId);
    const defaultNote = savedPartner ? `Client default: ${savedPartner.name}, ${dealText(saved.type, saved.value, doc.currency)}` : 'No default for this client yet';
    const options = ['<option value="">No referral partner</option>']
      .concat(list.map(p => `<option value="${esc(p.id)}"${p.id === ref.partnerId ? ' selected' : ''}>${esc(p.name)}</option>`)).join('');
    const on = !!ref.partnerId;
    const empty = list.length ? '' : `<p class="sub">No partners yet. Add one on the <button type="button" class="linklike" onclick="nav('${VIEW}')">Commissions page</button>.</p>`;
    return `<div class="panel-head"><h3>Referral commission</h3></div>
      <p class="sub outsourcing-hint">Internal only. Never shown on the PDF, Word file, WhatsApp text or client portal.</p>
      ${empty}
      <div class="referral-fields">
        <label class="outsourcing-field"><span>Partner</span><select data-rc-partner aria-label="Referral partner">${options}</select></label>
        <label class="outsourcing-field"><span>Reason</span><select data-rc-kind ${on ? '' : 'disabled'} aria-label="Referral reason">
          <option value="client"${ref.kind !== 'vendor' ? ' selected' : ''}>Brought the client</option>
          <option value="vendor"${ref.kind === 'vendor' ? ' selected' : ''}>Introduced a vendor</option></select></label>
        <label class="outsourcing-field"><span>Deal</span><select data-rc-type ${on ? '' : 'disabled'} aria-label="Commission deal">
          ${typeOptions(ref.type)}</select></label>
        <label class="outsourcing-field"><span>${ref.type === 'fixed' ? 'Amount' : 'Percent'}</span><input type="number" data-rc-value min="0" step="0.01" inputmode="decimal" value="${esc(ref.value ?? '')}" ${on ? '' : 'disabled'} aria-label="Commission value"></label>
        <label class="outsourcing-check" title="${esc(defaultNote)}"><input type="checkbox" data-rc-default ${pendingDefault.has(doc.id) ? 'checked' : ''} ${on ? '' : 'disabled'}><span>Save as this client's default</span></label>
      </div>
      ${on ? linesHtml(doc) : ''}
      <p class="outsourcing-summary" data-rc-summary aria-live="polite">${esc(summaryText(doc))}</p>`;
  }

  function renderEditorPanel() {
    const doc = currentInvoice();
    const app = document.getElementById('app');
    let panel = document.getElementById('referralPanel');
    if (!doc || !app) {
      if (panel) panel.remove();
      return;
    }
    applyClientDefault(doc);
    if (!panel) {
      panel = document.createElement('section');
      panel.className = 'panel outsourcing-panel referral-panel';
      panel.id = 'referralPanel';
    }
    panel.innerHTML = panelHtml(doc);
    // Sit just before the Outsourced services panel so neither panel keeps moving to the end.
    const outsourcing = document.getElementById('outsourcingPanel');
    if (outsourcing && outsourcing.parentNode === app) {
      if (outsourcing.previousElementSibling !== panel) app.insertBefore(panel, outsourcing);
    } else if (app.lastElementChild !== panel) {
      app.appendChild(panel);
    }
  }

  function readValue(panel) {
    const raw = String(panel.querySelector('[data-rc-value]').value ?? '').trim();
    const value = raw === '' ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  function onPanelEdit(event) {
    const panel = document.getElementById('referralPanel');
    const doc = currentInvoice();
    if (!panel || !doc) return;
    handled.add(doc.id);
    const target = event.target;
    if (target.matches('[data-rc-line]')) {
      const item = doc.items[Number(target.getAttribute('data-rc-line'))];
      if (item) { if (target.checked) delete item.referralSkip; else item.referralSkip = true; }
      const summary = panel.querySelector('[data-rc-summary]');
      if (summary) summary.textContent = summaryText(doc);
      return;
    }
    const partnerId = panel.querySelector('[data-rc-partner]').value;
    if (!partnerId) {
      delete doc.referral;
      markDefault(doc, false);
      if (event.type === 'change') renderEditorPanel();
      return;
    }
    if (target.matches('[data-rc-partner]')) {
      const p = partnerById(partnerId);
      const type = readType(p && p.defaultType);
      const value = p && Number.isFinite(Number(p.defaultValue)) && p.defaultValue !== '' ? Number(p.defaultValue) : null;
      doc.referral = { partnerId, kind: reasonFor(doc.referral && doc.referral.kind, type, false), type, value };
    } else {
      const type = readType(panel.querySelector('[data-rc-type]').value);
      const chosen = panel.querySelector('[data-rc-kind]').value === 'vendor' ? 'vendor' : 'client';
      doc.referral = {
        partnerId,
        kind: reasonFor(chosen, type, target.matches('[data-rc-type]') && !!doc.referral && doc.referral.type !== type),
        type,
        value: readValue(panel)
      };
    }
    if (target.matches('[data-rc-default]')) markDefault(doc, target.checked);
    if (event.type === 'change' && !target.matches('[data-rc-value]')) {
      renderEditorPanel();
    } else {
      const summary = panel.querySelector('[data-rc-summary]');
      if (summary) summary.textContent = summaryText(doc);
    }
  }

  const onAppEdit = guarded(event => {
    const target = event.target;
    if (target && target.closest && target.closest('#referralPanel')) onPanelEdit(event);
  });
  document.addEventListener('input', onAppEdit);
  document.addEventListener('change', onAppEdit);

  // ---- Bills follow invoices: sync inside every save ----
  function syncOnSave() {
    const messages = [];
    try { applyPendingDefaults(); } catch (error) { console.error('Saving the client default failed', error); }
    try {
      const result = window.crmReferral.syncCommissionBills(db, { today: today(), totalsFn: totals });
      result.created.forEach(b => messages.push(`Commission bill created: ${b.vendor} ${money(b.amount, b.currency)} (${b.sourceInvoiceNumber})`));
      result.updated.forEach(c => messages.push(`Commission bill updated: ${c.bill.vendor} ${money(c.from, c.fromCurrency || c.bill.currency)} → ${money(c.to, c.bill.currency)}`));
    } catch (error) {
      console.error('Commission bill sync failed; saving without it', error);
      messages.length = 0;
    }
    return messages;
  }

  if (typeof persist === 'function') {
    const persistBeforeReferral = persist;
    persist = function () {
      const messages = syncOnSave();
      const saved = persistBeforeReferral.apply(this, arguments);
      if (saved && messages.length && typeof toast === 'function') {
        setTimeout(guarded(() => toast(messages.join(' · '))), 1700);
      }
      return saved;
    };
  }

  if (typeof editVendorBill === 'function') {
    const editVendorBillBeforeReferral = editVendorBill;
    editVendorBill = function (id) {
      const bills = typeof db !== 'undefined' && db && Array.isArray(db.vendorBills) ? db.vendorBills : [];
      const bill = bills.find(item => item && item.id === id);
      if (bill && bill.autoReferral === true && bill.status !== 'Paid') {
        if (!confirm(`This bill follows invoice ${bill.sourceInvoiceNumber || ''}. Editing it here stops automatic updates for this bill. Continue?`)) return;
        delete bill.autoReferral; // keeps sourceInvoiceId, sourceInvoiceNumber and partnerId
      }
      return editVendorBillBeforeReferral.apply(this, arguments);
    };
  }

  // ---- Commissions page ----
  function partnersHtml() {
    const list = partners().slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (!list.length) return '<p class="sub">No referral partners yet. Add the people who bring you clients or introduce vendors.</p>';
    const rows = list.map(p => `<tr>
        <td data-label="Partner"><b>${esc(p.name)}</b>${p.note ? `<small class="sub"> · ${esc(p.note)}</small>` : ''}</td>
        <td data-label="Phone">${esc(p.phone || '')}</td>
        <td data-label="Default deal">${esc(p.defaultValue ? dealText(p.defaultType, p.defaultValue, 'INR') : 'Not set')}</td>
        <td data-label="Actions"><div class="actions"><button type="button" class="smallbtn" onclick="crmReferralUi.editPartner('${esc(p.id)}')">Edit</button><button type="button" class="smallbtn" onclick="crmReferralUi.deletePartner('${esc(p.id)}')">Delete</button></div></td>
      </tr>`).join('');
    return `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table referral-table referral-partners-table">
      <thead><tr><th>Partner</th><th>Phone</th><th>Default deal</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function summaryHtml() {
    const rows = engine.partnerSummary(db);
    if (!rows.length) return '<p class="sub">No commission yet. It appears here once a client pays an invoice that has a referral partner.</p>';
    return `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table referral-table">
      <thead><tr><th>Partner</th><th>Currency</th><th>Earned</th><th>Paid</th><th>Still due</th></tr></thead><tbody>${rows.map(r => `<tr>
        <td data-label="Partner">${esc(r.partner)}</td>
        <td data-label="Currency">${esc(r.currency)}</td>
        <td data-label="Earned" class="num">${esc(money(r.earned, r.currency))}</td>
        <td data-label="Paid" class="num">${esc(money(r.paid, r.currency))}</td>
        <td data-label="Still due" class="num">${esc(money(r.due, r.currency))}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function openBillsHtml() {
    const bills = ((db && db.vendorBills) || [])
      .filter(b => b && b.category === CATEGORY && b.status !== 'Paid')
      .slice().sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));
    if (!bills.length) return '<p class="sub">No open commission bills.</p>';
    return bills.map(b => `<div class="finance-bill-row outsourced-bill-row">
        <div><b>${esc(b.vendor)}</b><small>${b.sourceInvoiceNumber ? esc(b.sourceInvoiceNumber) + ' · ' : ''}Due ${esc(b.due || 'not set')}</small></div>
        <b>${esc(money(b.amount, b.currency))}</b>
        <div class="actions"><button type="button" class="smallbtn" onclick="markVendorBillPaid('${esc(b.id)}')">Mark paid</button></div>
      </div>`).join('');
  }

  // Quotes and proformas no invoice has been made from yet: listed so a deal is visible
  // before it is invoiced. Measured as if invoiced on the full deal value; nothing owed until paid.
  const CLOSED_QUOTE = ['Cancelled', 'Declined', 'Rejected', 'Expired', 'Lost'];
  function notInvoicedYet(doc, docs) {
    if (!doc || !doc.referral || !doc.referral.partnerId) return false;
    if (doc.type === 'Quotation' ? CLOSED_QUOTE.includes(doc.status) : doc.type !== 'Proforma' || doc.status === 'Cancelled') return false;
    const later = doc.type === 'Quotation' ? ['Invoice', 'Proforma'] : ['Invoice'];
    return !docs.some(d => d && d.id !== doc.id && d.status !== 'Cancelled' && later.includes(d.type)
      && (d.rootId === doc.id || d.sourceId === doc.id || d.sourceProformaId === doc.id
        || (d.payments || []).some(pay => pay && pay.sourceProformaId === doc.id)));
  }
  function asInvoice(doc) {
    return { ...doc, type: 'Invoice', status: 'Sent', items: (doc.items || []).map(item => { const copy = { ...item }; delete copy.proformaAmount; return copy; }) };
  }

  function invoicesHtml() {
    const rows = [];
    const docs = (db && db.documents) || [];
    docs.forEach(doc => {
      const pending = notInvoicedYet(doc, docs);
      const c = pending ? engine.invoiceCommission(asInvoice(doc), totals, docs) : engine.invoiceCommission(doc, totals, docs);
      if (!c) return;
      if (pending && doc.type === 'Quotation') { c.ratio = 0; c.earned = 0; }
      const p = partnerById(doc.referral.partnerId);
      rows.push(`<tr>
        <td data-label="Document"><button type="button" class="linklike" onclick="openDoc('${esc(doc.id)}')">${esc(doc.number || '')}</button>${pending ? `<small class="sub"> · ${esc(doc.type)}</small>` : ''}</td>
        <td data-label="Client">${esc((doc.client && doc.client.name) || '')}</td>
        <td data-label="Partner">${esc(p ? p.name : 'Deleted partner')}<small class="sub"> · ${esc(kindText(doc.referral.kind))}</small></td>
        <td data-label="Deal">${esc(dealText(doc.referral.type, doc.referral.value, c.currency))}</td>
        <td data-label="Commission" class="num">${esc(money(c.full, c.currency))}</td>
        <td data-label="Client paid">${esc(`${Math.round(c.ratio * 100)}%`)}</td>
        <td data-label="Owed so far" class="num">${esc(money(c.earned, c.currency))}${engine.reviewInvoice(db, doc).otherCurrency ? '<span class="outsourcing-note">Paid in another currency — check</span>' : ''}</td></tr>`);
    });
    if (!rows.length) return '<p class="sub">No jobs with a referral partner yet. Pick a partner on a quotation or invoice, under "Referral commission".</p>';
    return `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table referral-table">
      <thead><tr><th>Document</th><th>Client</th><th>Partner</th><th>Deal</th><th>Commission</th><th>Client paid</th><th>Owed so far</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
  }

  function pageHtml() {
    return pageHeader('Referral commission.', '<button type="button" class="primary" onclick="crmReferralUi.editPartner()">+ Partner</button>',
      'What you owe the people who bring you clients or vendors. Commission is owed only once the client pays. Internal only; never shown to clients.')
      + `<section class="panel referral-partners"><div class="panel-head"><h3>Referral partners</h3></div>${partnersHtml()}</section>`
      + `<section class="panel referral-summary"><div class="panel-head"><h3>Partner summary</h3></div>${summaryHtml()}</section>`
      + `<section class="panel referral-open-bills"><div class="panel-head"><h3>Open commission bills</h3></div>${openBillsHtml()}</section>`
      + `<section class="panel referral-invoices"><div class="panel-head"><h3>Jobs with commission</h3><p class="sub">Each job uses the deal set on its own document. Quotes are listed until the invoice is made.</p></div>${invoicesHtml()}</section>`;
  }

  // ---- Partner editor ----
  function editPartner(id) {
    const found = partnerById(id);
    const p = found ? { ...found } : { id: uid(), name: '', phone: '', note: '', defaultType: 'percent', defaultValue: 10 };
    recordDraft = p;
    modal(found ? 'Edit referral partner' : 'New referral partner', `
      <label>Name *<input id="rc-name" value="${esc(p.name)}" required></label>
      <label>Phone<input id="rc-phone" value="${esc(p.phone || '')}" inputmode="tel"></label>
      <label>Default deal<select id="rc-type">${typeOptions(p.defaultType)}</select></label>
      <label>Percent or amount<input id="rc-value" type="number" min="0" step="0.01" value="${esc(p.defaultValue ?? '')}"></label>
      <label class="full">Note<input id="rc-note" value="${esc(p.note || '')}" placeholder="e.g. Architect, brings interior clients"></label>
      <p class="sub full">The usual deal fills in when you pick this partner on an invoice. You can change it per invoice.</p>`,
      () => savePartner(p, !found));
  }

  function savePartner(base, isNew) {
    const val = id => String((document.getElementById(id) || {}).value ?? '').trim();
    const error = document.getElementById('recordError');
    const name = val('rc-name');
    const defaultType = readType(val('rc-type'));
    const rawValue = val('rc-value');
    const defaultValue = rawValue === '' ? null : Number(rawValue);
    let problem = '';
    if (!name) problem = 'Enter the partner name.';
    else if (partners().some(p => p.id !== base.id && String(p.name).trim().toLowerCase() === name.toLowerCase())) problem = 'A partner with this name already exists.';
    else if (defaultValue !== null && !engine.validReferral({ partnerId: 'x', type: defaultType, value: defaultValue })) problem = 'Enter a % up to 100, or a fixed amount above zero.';
    if (problem) { if (error) error.textContent = problem; return; }
    const partner = { ...base, name, phone: val('rc-phone'), note: val('rc-note'), defaultType, defaultValue };
    if (commitChange(() => {
      db.referralPartners = Array.isArray(db.referralPartners) ? db.referralPartners : [];
      const at = db.referralPartners.findIndex(p => p.id === partner.id);
      if (at >= 0) db.referralPartners.splice(at, 1, partner); else db.referralPartners.push(partner);
    }, `${isNew ? 'Added' : 'Updated'} referral partner ${name}`)) {
      closeSaved();
    }
  }

  function deletePartner(id) {
    const p = partnerById(id);
    if (!p) return;
    const open = ((db && db.vendorBills) || []).filter(b => b && b.category === CATEGORY && b.partnerId === id && b.status !== 'Paid');
    if (open.length) {
      toast(`${p.name} has ${open.length} open commission bill${open.length === 1 ? '' : 's'}. Pay or remove them first.`);
      return;
    }
    if (!confirm(`Delete ${p.name}? Paid commission stays in Accounts. Invoices linked to ${p.name} stop creating commission bills.`)) return;
    commitChange(() => {
      db.referralPartners = partners().filter(x => x.id !== id);
      if (Array.isArray(db.referralDefaults)) db.referralDefaults = db.referralDefaults.filter(d => d && d.partnerId !== id);
    }, `Deleted referral partner ${p.name}`);
  }

  window.crmReferralUi = { panelHtml, pageHtml, markDefault, reasonFor, editPartner: guarded(editPartner), deletePartner: guarded(deletePartner) };

  // ---- Navigation ----
  function addNavButton() {
    const navEl = document.getElementById('nav');
    if (!navEl || navEl.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#8377;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => window.nav(VIEW);
    const anchor = navEl.querySelector('[title="Outsourced"]') || navEl.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button);
    else navEl.append(button);
  }

  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Commissions More entry failed', error); }

  const afterRender = guarded(function () {
    if (view === VIEW && !draft) {
      const app = document.getElementById('app');
      if (app) app.innerHTML = pageHtml();
    }
    renderEditorPanel();
    addNavButton();
  });

  if (typeof window.render === 'function') {
    const renderBeforeReferral = window.render;
    window.render = function () {
      const result = renderBeforeReferral.apply(this, arguments);
      afterRender();
      return result;
    };
  }
  afterRender();
})();
