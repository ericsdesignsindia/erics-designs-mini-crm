'use strict';

/*
 * Vendors section (2026-12-17): a directory of everyone the studio pays, with details, payment
 * terms, jobs, bills and balance per vendor. Rules live in vendors-engine.js; this file is the
 * page, the editor and the name suggestions on outsourced lines and vendor bills.
 * Pattern: outsourced-section.js (own view, sidebar button, mobile More entry).
 * Spec: docs/superpowers/specs/2026-12-17-vendor-directory-design.md
 */
(function () {
  if (window.__vendorsInstalled) return;
  const engine = window.crmVendors;
  if (!engine || typeof engine.directory !== 'function') {
    console.error('Vendors section disabled: vendors-engine.js is missing.');
    return;
  }
  window.__vendorsInstalled = true;
  const VIEW = 'Vendors';
  const LIST_ID = 'crmVendorNames';
  let openKey = null; // vendor shown in detail, by key; null = the list
  let search = '';
  const guarded = fn => function () {
    try { return fn.apply(this, arguments); } catch (error) { console.error('Vendors error', error); }
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const js = value => esc(String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  function money(value, currency) {
    const n = Number(value) || 0;
    const text = Math.abs(n).toLocaleString(currency === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : ''}${currency === 'AED' ? 'AED ' : '₹'}${text}`;
  }
  const termsText = v => (v.advancePercent !== null ? `${v.advancePercent}% advance, balance on delivery` : v.type === 'Service provider' ? 'Follows client payments' : '—');
  const totalsText = (v, field) => (v.totals.length ? v.totals.map(t => money(t[field], t.currency)).join(' · ') : '—');

  // ---- List ----
  function listHtml() {
    const all = engine.directory(db);
    const q = search.trim().toLowerCase();
    const rows = all.filter(v => !q || [v.name, v.type, v.phone, v.contact, v.gstin].some(x => String(x || '').toLowerCase().includes(q)));
    const body = rows.map(v => `<tr>
        <td data-label="Vendor"><button type="button" class="linklike" onclick="crmVendorUi.open('${js(v.key)}')">${esc(v.name)}</button>${v.saved ? '' : '<small class="sub vendor-unsaved"> · details not added</small>'}</td>
        <td data-label="Type">${esc(v.type)}</td>
        <td data-label="Phone">${esc(v.phone || '—')}</td>
        <td data-label="Terms">${esc(termsText(v))}</td>
        <td data-label="Owed" class="num">${esc(totalsText(v, 'owed'))}</td>
        <td data-label="Paid" class="num">${esc(totalsText(v, 'paid'))}</td>
        <td data-label="Still due" class="num">${esc(totalsText(v, 'due'))}</td>
      </tr>`).join('');
    const table = all.length ? (rows.length ? `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table vendors-table">
        <thead><tr><th>Vendor</th><th>Type</th><th>Phone</th><th>Terms</th><th>Owed</th><th>Paid</th><th>Still due</th></tr></thead>
        <tbody>${body}</tbody></table></div>` : '<p class="sub">No vendor matches that search.</p>')
      : '<p class="sub">No vendors yet. Add one, or they appear here when you outsource a line, add a vendor bill or a subscription.</p>';
    return pageHeader('Vendors.', '<button type="button" class="primary" onclick="crmVendorUi.edit()">+ Vendor</button>',
      'Everyone you pay: service providers, suppliers and subscriptions. Internal only; never shown to clients.')
      + `<section class="panel vendors-list"><div class="toolbar"><input id="vendorSearch" aria-label="Search vendors" placeholder="Search name, type, phone or GSTIN…" value="${esc(search)}" oninput="crmVendorUi.search(this.value)"></div><div id="vendorRows">${table}</div></section>`;
  }

  // ---- Detail ----
  const row = (label, value) => (value ? `<div><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');
  function detailHtml(v) {
    const details = [row('Contact person', v.contact), row('Phone', v.phone), row('Email', v.email), row('GSTIN', v.gstin),
      row('Bank account', v.bank), row('UPI ID', v.upi), row('Payment terms', termsText(v)), row('Note', v.note)].join('');
    const totals = v.totals.length ? v.totals.map(t => `<div class="vendor-total"><span>${esc(t.currency)}</span><b>${esc(money(t.due, t.currency))}</b><small>still due · ${esc(money(t.owed, t.currency))} owed · ${esc(money(t.paid, t.currency))} paid</small></div>`).join('')
      : '<p class="sub">No bills yet.</p>';
    const jobs = v.jobs.length ? `<div class="outsourcing-report-scroll"><table class="outsourcing-report-table">
        <thead><tr><th>Document</th><th>Client</th><th>Date</th><th>Services</th><th>Cost</th></tr></thead><tbody>${v.jobs.map(j => `<tr>
        <td data-label="Document"><button type="button" class="linklike" onclick="openDoc('${js(j.id)}')">${esc(j.number || j.type)}</button><small class="sub"> · ${esc(j.type)}</small></td>
        <td data-label="Client">${esc(j.client)}</td><td data-label="Date">${esc(j.date || '—')}</td>
        <td data-label="Services">${esc(j.services.join(', ') || '—')}</td>
        <td data-label="Cost" class="num">${esc(money(j.cost, j.currency))}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="sub">No jobs yet. Jobs appear when a quotation, proforma or invoice has an outsourced line for this vendor.</p>';
    const billRow = (b, open) => `<div class="finance-bill-row outsourced-bill-row">
        <div><b>${esc(b.category || 'Bill')}</b><small>${b.sourceInvoiceNumber ? esc(b.sourceInvoiceNumber) + ' · ' : ''}${open ? `Due ${esc(b.due || 'not set')}` : `Paid ${esc(b.paidDate || '')}${b.paymentMode ? ' · ' + esc(b.paymentMode) : ''}`}</small></div>
        <b>${esc(money(b.amount, b.currency === 'AED' ? 'AED' : 'INR'))}</b>
        <div class="actions">${open ? `<button type="button" class="smallbtn" onclick="markVendorBillPaid('${js(b.id)}')">Mark paid</button>` : '<span class="sub">Paid</span>'}</div>
      </div>`;
    const header = pageHeader(esc(v.name) + '.', `<button type="button" onclick="crmVendorUi.back()">← All vendors</button><button type="button" class="primary" onclick="crmVendorUi.edit('${js(v.key)}')">${v.saved ? 'Edit details' : 'Add details'}</button>`,
      `${esc(v.type)}. Internal only; never shown to clients.`);
    return header
      + `<section class="panel vendor-overview"><div class="vendor-totals">${totals}</div>${details ? `<div class="vendor-details">${details}</div>` : '<p class="sub">No contact or bank details yet. Use “Add details”.</p>'}</section>`
      + `<section class="panel vendor-jobs"><div class="panel-head"><h3>Jobs</h3></div>${jobs}</section>`
      + `<section class="panel vendor-open-bills"><div class="panel-head"><h3>Bills to pay</h3></div>${v.openBills.length ? v.openBills.map(b => billRow(b, true)).join('') : '<p class="sub">Nothing to pay.</p>'}</section>`
      + `<section class="panel vendor-paid-bills"><div class="panel-head"><h3>Payments made</h3></div>${v.paidBills.length ? v.paidBills.map(b => billRow(b, false)).join('') : '<p class="sub">No payments yet.</p>'}</section>`
      + (v.canDelete ? `<p class="vendor-delete"><button type="button" class="danger smallbtn" onclick="crmVendorUi.remove('${js(v.key)}')">Delete vendor</button></p>` : '');
  }

  function pageHtml() {
    if (openKey) {
      const v = engine.detail(db, openKey);
      if (v) return detailHtml(v);
      openKey = null;
    }
    return listHtml();
  }

  // ---- Editor ----
  function edit(key) {
    const found = key ? engine.detail(db, key) : null;
    const v = found || { id: '', key: '', keys: [], name: '', type: 'Supplier', contact: '', phone: '', email: '', gstin: '', bank: '', upi: '', note: '', advancePercent: null, saved: false };
    const advance = v.advancePercent !== null;
    modal(v.saved ? 'Edit vendor' : found ? 'Add vendor details' : 'New vendor', `
      <label>Name *<input id="vd-name" value="${esc(v.name)}" required></label>
      <label>Type<select id="vd-type">${engine.TYPES.map(t => `<option${t === v.type ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Contact person<input id="vd-contact" value="${esc(v.contact)}"></label>
      <label>Phone<input id="vd-phone" value="${esc(v.phone)}" inputmode="tel"></label>
      <label>Email<input id="vd-email" type="email" value="${esc(v.email)}"></label>
      <label>GSTIN<input id="vd-gstin" value="${esc(v.gstin)}" autocapitalize="characters"></label>
      <label>Bank account<input id="vd-bank" value="${esc(v.bank)}" placeholder="Bank, account number, IFSC"></label>
      <label>UPI ID<input id="vd-upi" value="${esc(v.upi)}"></label>
      <label>Payment terms<select id="vd-terms"><option value="payments"${advance ? '' : ' selected'}>Follows client payments</option><option value="advance"${advance ? ' selected' : ''}>Advance, balance on delivery</option></select></label>
      <label>Advance %<input id="vd-pct" type="number" min="1" max="99" step="1" inputmode="numeric" value="${advance ? esc(v.advancePercent) : ''}"></label>
      <label class="full">Note<input id="vd-note" value="${esc(v.note)}"></label>
      <p class="sub full">Payment terms apply to outsourced work: an advance once the client pays anything, the balance once the work is ticked delivered and the client has paid in full. Details stay internal.</p>`,
      () => save(found));
  }

  function save(found) {
    const read = id => String((document.getElementById(id) || {}).value ?? '').trim();
    const error = document.getElementById('recordError');
    const name = read('vd-name');
    const advance = read('vd-terms') === 'advance';
    const pct = Number(read('vd-pct'));
    const newKey = engine.vendorKey(name);
    const list = engine.directory(db);
    const owner = list.find(v => v.keys.includes(newKey));
    let problem = '';
    if (!name || !newKey) problem = 'Enter the vendor name.';
    else if (owner && owner.saved && (!found || owner.id !== found.id)) problem = 'A vendor with this name already exists.';
    else if (!found && owner) problem = 'This vendor is already listed. Open it and use “Add details”.';
    else if (advance && !(Number.isFinite(pct) && pct >= 1 && pct <= 99)) problem = 'Enter an advance between 1 and 99%.';
    if (problem) { if (error) error.textContent = problem; return; }
    const keys = engine.keysAfterRename(found ? found.keys : [], name);
    const record = {
      id: (found && found.id) || (typeof uid === 'function' ? uid() : 'v-' + Date.now()),
      name, keys, type: read('vd-type'), contact: read('vd-contact'), phone: read('vd-phone'), email: read('vd-email'),
      gstin: read('vd-gstin').toUpperCase(), bank: read('vd-bank'), upi: read('vd-upi'), note: read('vd-note')
    };
    if (commitChange(() => {
      db.vendors = Array.isArray(db.vendors) ? db.vendors : [];
      const at = db.vendors.findIndex(r => r && r.id === record.id);
      if (at >= 0) db.vendors.splice(at, 1, record); else db.vendors.push(record);
      // Terms stay keyed as the provider-bill engine reads them: under the vendor's first key.
      const terms = Array.isArray(db.providerTerms) ? db.providerTerms.filter(t => t && !keys.includes(t.key)) : [];
      if (advance) terms.push({ key: keys[0], advancePercent: pct });
      db.providerTerms = terms;
    }, `${found && found.saved ? 'Updated' : 'Added'} vendor ${name}`)) {
      openKey = keys[0];
      closeSaved();
      render();
    }
  }

  function remove(key) {
    const v = engine.detail(db, key);
    if (!v || !v.canDelete) return;
    if (!confirm(`Delete vendor ${v.name}? Its saved details are removed. This cannot be undone.`)) return;
    if (commitChange(() => {
      db.vendors = (db.vendors || []).filter(r => r && r.id !== v.id);
      db.providerTerms = (db.providerTerms || []).filter(t => t && !v.keys.includes(t.key));
    }, `Deleted vendor ${v.name}`)) {
      openKey = null;
      render();
    }
  }

  // ---- Name suggestions on outsourced lines and vendor bills ----
  function refreshSuggestions() {
    let list = document.getElementById(LIST_ID);
    if (!list) {
      list = document.createElement('datalist');
      list.id = LIST_ID;
      document.body.append(list);
    }
    const options = engine.names(db).map(n => `<option value="${esc(n)}"></option>`).join('');
    if (list.innerHTML !== options) list.innerHTML = options;
    document.querySelectorAll('[data-os-provider], #bill-vendor').forEach(input => {
      if (input.getAttribute('list') !== LIST_ID) input.setAttribute('list', LIST_ID);
    });
  }

  if (typeof window.editVendorBill === 'function') {
    const editVendorBillBeforeVendors = window.editVendorBill;
    window.editVendorBill = function () {
      const result = editVendorBillBeforeVendors.apply(this, arguments);
      guarded(refreshSuggestions)();
      return result;
    };
  }

  // ---- Navigation ----
  function addNavButton() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#9878;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => { openKey = null; window.nav(VIEW); };
    const anchor = nav.querySelector('[title="Outsourced"]') || nav.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button);
    else nav.append(button);
  }

  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Vendors More entry failed', error); }

  const afterRender = guarded(function () {
    if (view === VIEW && !draft) {
      const app = document.getElementById('app');
      if (app) app.innerHTML = pageHtml();
    }
    addNavButton();
    refreshSuggestions();
  });

  window.crmVendorUi = {
    pageHtml,
    open: guarded(key => { openKey = key; window.nav(VIEW); }),
    back: guarded(() => { openKey = null; render(); }),
    edit: guarded(edit),
    remove: guarded(remove),
    search: guarded(value => {
      search = String(value || '');
      const box = document.getElementById('vendorRows');
      if (!box) return;
      const holder = document.createElement('div');
      holder.innerHTML = listHtml();
      const fresh = holder.querySelector('#vendorRows');
      if (fresh) box.innerHTML = fresh.innerHTML; // keep the search box (and its cursor) in place
    })
  };

  if (typeof window.render === 'function') {
    const renderBeforeVendors = window.render;
    window.render = function () {
      const result = renderBeforeVendors.apply(this, arguments);
      afterRender();
      return result;
    };
  }
})();
