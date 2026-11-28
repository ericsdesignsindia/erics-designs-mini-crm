'use strict';

/*
 * Client payment ledger screens.
 *  - "Ledger" section on the client profile (statement of account per currency,
 *    date range, overdue marks, Download PDF).
 *  - "Ledger" view: overview of every client per currency with search and sort.
 * Pattern: outsourced-section.js (own view, sidebar button, mobile More entry)
 * and outsourcing.js (guarded afterRender). Numbers come from crmLedger only.
 * The on-screen notes (e.g. "Marked paid, no payment recorded") are for the
 * owner; the client PDF never prints them.
 */
(function () {
  if (window.__clientLedgerInstalled) return;
  const engine = window.crmLedger;
  if (!engine || typeof engine.clientStatement !== 'function' || typeof engine.overview !== 'function') {
    console.error('Client ledger disabled: crmLedger engine is missing.');
    return;
  }
  window.__clientLedgerInstalled = true;
  const VIEW = 'Ledger';
  const guarded = fn => function () {
    try { return fn.apply(this, arguments); } catch (error) { console.error('Client ledger error', error); }
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const money = (value, currency) => {
    const n = Number(value) || 0;
    const text = Math.abs(n).toLocaleString(currency === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '−' : ''}${currency === 'AED' ? 'AED ' : '₹'}${text}`;
  };

  // Per-client statement filters (kept while the owner stays on that client).
  const ui = { clientId: '', currency: '', from: '', to: '', preset: 'all' };
  const PRESET_LABELS = { all: 'All dates', 'this-month': 'This month', 'last-month': 'Last month', 'this-quarter': 'This quarter', 'this-fy': 'This financial year', 'last-fy': 'Last financial year', custom: 'Custom dates' };
  const AGING_LABELS = { current: 'Not yet due', d1_30: '1–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90_plus: '90+ days' };
  const dayText = n => n === 1 ? '1 day' : n + ' days';
  // Overview search and sort.
  const overviewUi = { search: '', key: 'name', dir: 'asc' };

  const engineOptions = extra => ({ totalsFn: totals, statusFn: status, today: today(), ...extra });

  // ----- client profile statement -----

  function statementHtml(clientId) {
    const currencies = engine.clientCurrencies(db, clientId, { statusFn: status });
    if (!currencies.length) {
      return '<div class="panel-head"><h3>Ledger</h3></div><p class="sub">No invoices or payments for this client yet.</p>';
    }
    // open() sets ui.clientId and ui.currency first, so a row's currency survives here.
    if (ui.clientId !== clientId) { ui.clientId = clientId; ui.currency = currencies[0]; ui.from = ''; ui.to = ''; ui.preset = 'all'; }
    if (!currencies.includes(ui.currency)) ui.currency = currencies[0];
    const st = engine.clientStatement(db, clientId, engineOptions({ currency: ui.currency, from: ui.from, to: ui.to }));
    const cur = st.currency;
    const bal = v => engine.balanceText(v, x => money(x, cur));
    const rows = [];
    if (ui.from || st.opening) {
      rows.push(`<tr class="ledger-opening"><td data-label="Date">${esc(ui.from || '')}</td><td data-label="Document"></td><td data-label="Details">Opening balance</td><td data-label="Charged" class="num"></td><td data-label="Paid" class="num"></td><td data-label="Balance" class="num">${esc(bal(st.opening))}</td></tr>`);
    }
    st.rows.forEach(r => {
      const tags = (r.overdue ? ` <span class="ledger-tag is-overdue">Overdue · ${esc(dayText(r.daysOverdue || 0))}</span>` : '')
        + (r.note ? `<small class="ledger-note">${esc(r.note)}</small>` : '')
        + rowActions(r);
      const credit = r.paid || r.adjusted;
      rows.push(`<tr class="ledger-${esc(r.kind)}${r.overdue ? ' is-overdue' : ''}"><td data-label="Date">${esc(r.date)}</td><td data-label="Document">${esc(r.number)}</td><td data-label="Details">${esc(r.details)}${tags}</td><td data-label="Charged" class="num">${r.charged ? esc(money(r.charged, cur)) : ''}</td><td data-label="Paid" class="num">${credit ? esc(money(credit, cur)) : ''}</td><td data-label="Balance" class="num">${esc(bal(r.balance))}</td></tr>`);
    });
    if (!st.rows.length) rows.push('<tr><td colspan="6" class="sub">No transactions in this period.</td></tr>');
    const overdue = st.overdue.amount > 0
      ? `<p class="ledger-overdue-summary">Overdue as of ${esc(today())}: <b>${esc(money(st.overdue.amount, cur))}</b>${st.overdue.since ? ` (oldest due ${esc(st.overdue.since)}, ${esc(dayText(st.overdue.days || 0))} ago)` : ''}</p>`
      : '';
    const presetOptions = Object.entries(PRESET_LABELS).filter(([k]) => k !== 'custom' || ui.preset === 'custom').map(([k, label]) => `<option value="${k}"${k === ui.preset ? ' selected' : ''}>${esc(label)}</option>`).join('');
    const agingLine = agingHtml(st.aging, cur);
    const options = currencies.map(c => `<option value="${c}"${c === ui.currency ? ' selected' : ''}>${c}</option>`).join('');
    return `<div class="panel-head"><h3>Ledger</h3></div>
      <div class="ledger-controls">
        <label>Currency<select id="clientLedgerCurrency" aria-label="Statement currency" onchange="crmClientLedger.set('currency',this.value)">${options}</select></label>
        <label>Period<select id="clientLedgerPreset" aria-label="Statement period" onchange="crmClientLedger.preset(this.value)">${presetOptions}</select></label>
        <label>From<input type="date" id="clientLedgerFrom" aria-label="Statement from date" value="${esc(ui.from)}" onchange="crmClientLedger.set('from',this.value)"></label>
        <label>To<input type="date" id="clientLedgerTo" aria-label="Statement to date" value="${esc(ui.to)}" onchange="crmClientLedger.set('to',this.value)"></label>
        <button type="button" class="primary ledger-download" onclick="crmClientLedger.download('${esc(clientId)}')">Download PDF</button>
        <button type="button" class="ledger-send" onclick="crmClientLedger.downloadStatementExcel('${esc(clientId)}')">Excel</button>
        <button type="button" class="ledger-send" onclick="crmClientLedger.sendWhatsApp('${esc(clientId)}')">WhatsApp</button>
        <button type="button" class="ledger-send" onclick="crmClientLedger.sendEmail('${esc(clientId)}')">Email</button>
      </div>
      <div class="outsourcing-report-scroll"><table class="outsourcing-report-table ledger-table">
        <thead><tr><th>Date</th><th>Document</th><th>Details</th><th>Charged</th><th>Paid</th><th>Balance</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table></div>
      <p class="ledger-totals">Charged <b>${esc(money(st.totals.charged, cur))}</b> · Paid <b>${esc(money(st.totals.paid, cur))}</b>${st.totals.adjusted ? ` · TDS &amp; adjustments <b>${esc(money(st.totals.adjusted, cur))}</b>` : ''} · Balance <b>${esc(bal(st.totals.balance))}</b></p>
      ${overdue}${agingLine}`;
  }

  // Unpaid invoice balances by how long they are past due.
  function agingHtml(aging, cur) {
    if (!aging) return '';
    const keys = Object.keys(AGING_LABELS);
    if (!keys.some(k => aging[k] > 0)) return '';
    return `<p class="ledger-aging">${keys.map(k => `<span class="ledger-aging-${k}${aging[k] > 0 ? ' has-amount' : ''}">${esc(AGING_LABELS[k])} <b>${esc(money(aging[k], cur))}</b></span>`).join('')}</p>`;
  }

  // Invoice rows with money still due can be settled by TDS, discount or write-off; adjustments can be removed.
  function rowActions(r) {
    if (!window.crmAdjustments) return '';
    if (r.kind === 'adjustment' && r.adjustmentId) return ` <button type="button" class="linklike ledger-row-action" onclick="crmAdjustments.remove('${esc(r.documentId)}','${esc(r.adjustmentId)}')">Remove</button>`;
    if (r.kind !== 'invoice') return '';
    const doc = (db.documents || []).find(d => d.id === r.documentId);
    if (!doc || !(Number(totals(doc).balance) > 0.005)) return '';
    return ` <button type="button" class="linklike ledger-row-action" onclick="crmAdjustments.open('${esc(r.documentId)}')">TDS / adjust</button>`;
  }

  function renderClientSection() {
    const app = document.getElementById('app');
    if (!app || !selectedClient) return;
    let section = document.getElementById('clientLedger');
    if (!section) {
      section = document.createElement('section');
      section.className = 'panel client-ledger';
      section.id = 'clientLedger';
    }
    section.innerHTML = statementHtml(selectedClient);
    if (section.parentNode !== app) app.appendChild(section);
  }

  function refreshClientSection() {
    const section = document.getElementById('clientLedger');
    if (section && selectedClient) section.innerHTML = statementHtml(selectedClient);
  }

  function safeName(value) { return String(value || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function pdfFileName(clientName, currency, to) {
    return `Statement ${safeName(clientName) || 'Client'} ${currency === 'AED' ? 'AED' : 'INR'} ${to || today()}.pdf`;
  }

  // Same logo file createNativeDocumentPdf loads (that code is inline there, so it is mirrored here).
  async function loadLogo() {
    try {
      const response = await fetch('./assets/pdf-quotation-logo-clean.png', { cache: 'no-store' });
      if (!response.ok) return '';
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (error) { return ''; }
  }

  async function statementFile(client) {
    const statement = engine.clientStatement(db, client.id, engineOptions({ currency: ui.currency, from: ui.from, to: ui.to }));
    const jsPDF = await loadInvoicePdfLibrary();
    const logo = await loadLogo();
    const file = await window.createStatementPdf(statement, {
      business: db.settings || {}, client, jsPDF, logo, profile: getPdfProfile('Invoice'),
      from: ui.from, to: ui.to, today: today()
    });
    return { statement, file: new File([file], pdfFileName(client.name, statement.currency, ui.to), { type: 'application/pdf' }) };
  }

  function statementMessage(client, statement) {
    const cur = statement.currency;
    const due = engine.balanceText(statement.totals.balance, x => money(x, cur));
    const period = ui.from || ui.to ? ` for ${ui.from || 'the start'} to ${ui.to || today()}` : '';
    return `Hello ${client.contact || client.name},\n\nPlease find your statement of account${period} from ${(db.settings && db.settings.name) || "Eric's Designs"} attached.\nBalance: ${due}\n\nThank you.`;
  }

  function fileBase64(file) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = reject; r.readAsDataURL(file); });
  }

  // WhatsApp: send through the WhatsApp integration when set up; otherwise share the PDF
  // (phones) or download it and open the client's chat, like invoices do.
  async function sendWhatsApp(clientId) {
    const client = (db.clients || []).find(c => c.id === clientId);
    if (!client) return;
    let phone = String(client.phone || '').replace(/\D/g, '');
    if (!phone) { toast('Add the client WhatsApp number, including country code, first.'); return; }
    if (phone.length === 10) phone = '91' + phone;
    // The WhatsApp integration sends immediately, so always ask first.
    if (!confirm('Send the ' + (ui.currency === 'AED' ? 'AED' : 'INR') + ' statement to ' + client.name + ' on WhatsApp (+' + phone + ')?')) return;
    try {
      toast('Preparing the statement PDF…');
      const { statement, file } = await statementFile(client);
      const message = statementMessage(client, statement);
      if (window.erpApi?.whatsappStatus && window.erpApi?.sendInvoiceWhatsApp) {
        const ws = await window.erpApi.whatsappStatus().catch(() => ({}));
        if (ws.configured) {
          await window.erpApi.sendInvoiceWhatsApp({ to: phone, filename: file.name, mimeType: file.type, base64: await fileBase64(file), caption: `Statement of account · ${client.name}` });
          toast('Statement sent on WhatsApp.');
          return;
        }
      }
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ title: 'Statement of account', text: message, files: [file] }); return; }
      downloadPdfFile(file);
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message + '\n\nThe statement PDF has been downloaded. Please attach it from your Downloads folder.')}`, '_blank', 'noopener');
      toast('PDF downloaded. Attach it in the WhatsApp chat that opened.');
    } catch (error) {
      console.error('Statement WhatsApp error', error);
      toast((error && error.message) || 'Could not prepare the statement for WhatsApp.');
    }
  }

  // Email: compose in the CRM and send with the PDF attached through the connected Gmail.
  function sendEmail(clientId) {
    const client = (db.clients || []).find(c => c.id === clientId);
    if (!client) return;
    const cur = ui.currency === 'AED' ? 'AED' : 'INR';
    const statement = engine.clientStatement(db, clientId, engineOptions({ currency: cur, from: ui.from, to: ui.to }));
    const subject = `Statement of account · ${client.name}`;
    modal('Email statement', `<label class="span2">To<input id="statement-email-to" type="email" value="${esc(client.email || '')}" required></label>
      <label class="span2">Subject<input id="statement-email-subject" value="${esc(subject)}" required></label>
      <label class="span2">Message<textarea id="statement-email-body" rows="7">${esc(statementMessage(client, statement))}</textarea></label>
      <p class="sub span2">The statement PDF is attached automatically.</p>`, () => emailStatement(clientId));
  }

  async function emailStatement(clientId) {
    const client = (db.clients || []).find(c => c.id === clientId);
    const to = (document.getElementById('statement-email-to') || {}).value || '';
    const subject = (document.getElementById('statement-email-subject') || {}).value || '';
    const body = (document.getElementById('statement-email-body') || {}).value || '';
    const error = document.getElementById('recordError');
    if (!client || !to || !subject || !body) { if (error) error.textContent = 'Add a recipient, subject and message.'; return; }
    const button = document.querySelector('#recordForm button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Sending…'; }
    try {
      const { file } = await statementFile(client);
      await window.erpApi.sendDocumentEmail({ to, subject, body, filename: file.name, mimeType: file.type, base64: await fileBase64(file) });
      const email = { id: uid(), clientId, to, subject, body, sentAt: new Date().toISOString(), status: 'Sent' };
      if (commitChange(() => { db.emailLog = Array.isArray(db.emailLog) ? db.emailLog : []; db.emailLog.push(email); }, `Emailed statement to ${to}`)) { closeSaved(); toast('Statement emailed.'); }
    } catch (err) {
      if (error) error.textContent = (err && err.message) || 'Could not send the email. Connect Gmail in Settings, or download the PDF and attach it yourself.';
      if (button) { button.disabled = false; button.textContent = 'Save'; }
    }
  }

  // ----- Excel exports (for the accountant) -----
  const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  function saveBytes(bytes, name) {
    const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function excelReady() {
    if (window.crmXlsx && window.crmDocx && window.crmDocx.zip) return true;
    toast('The Excel export is still loading. Try again in a moment.');
    return false;
  }
  function downloadOverviewExcel() {
    if (!excelReady()) return;
    try {
      const overview = engine.overview(db, engineOptions({}));
      saveBytes(window.crmXlsx.workbook([window.crmXlsx.overviewSheet(overview, today())], window.crmDocx.zip), `Client ledger ${today()}.xlsx`);
      toast('Ledger Excel file downloaded.');
    } catch (error) { console.error('Ledger Excel error', error); toast((error && error.message) || 'Could not create the Excel file.'); }
  }
  function downloadStatementExcel(clientId) {
    if (!excelReady()) return;
    try {
      const client = (db.clients || []).find(c => c.id === clientId);
      if (!client) return;
      const statement = engine.clientStatement(db, clientId, engineOptions({ currency: ui.currency, from: ui.from, to: ui.to }));
      const sheet = window.crmXlsx.statementSheet(statement, { clientName: client.name, from: ui.from, to: ui.to, today: today() });
      saveBytes(window.crmXlsx.workbook([sheet], window.crmDocx.zip), pdfFileName(client.name, statement.currency, ui.to).replace(/\.pdf$/, '.xlsx'));
      toast('Statement Excel file downloaded.');
    } catch (error) { console.error('Statement Excel error', error); toast((error && error.message) || 'Could not create the Excel file.'); }
  }

  async function download(clientId) {
    try {
      const client = (db.clients || []).find(c => c.id === clientId);
      if (!client) return;
      toast('Creating statement PDF…');
      const { file: named } = await statementFile(client);
      downloadPdfFile(named);
      toast('Statement PDF downloaded.');
    } catch (error) {
      console.error('Statement PDF error', error);
      toast((error && error.message) || 'Could not create the statement PDF.');
    }
  }

  function set(key, value) {
    if (key !== 'currency' && key !== 'from' && key !== 'to') return;
    ui[key] = String(value || '');
    if (key !== 'currency') ui.preset = ui.from || ui.to ? 'custom' : 'all';
    refreshClientSection();
  }

  function preset(value) {
    if (!Object.prototype.hasOwnProperty.call(PRESET_LABELS, value) || value === 'custom') return;
    const range = engine.presetRange(value, today());
    ui.preset = value; ui.from = range.from; ui.to = range.to;
    refreshClientSection();
  }

  // ----- overview -----

  const SORTERS = {
    name: (a, b) => a.name.localeCompare(b.name),
    currency: (a, b) => a.currency.localeCompare(b.currency),
    invoiced: (a, b) => a.invoiced - b.invoiced,
    paid: (a, b) => a.paid - b.paid,
    outstanding: (a, b) => a.outstanding - b.outstanding,
    overdue: (a, b) => a.overdue - b.overdue,
    oldestOverdueDays: (a, b) => (a.oldestOverdueDays || 0) - (b.oldestOverdueDays || 0),
    lastPayment: (a, b) => String(a.lastPayment || '').localeCompare(String(b.lastPayment || ''))
  };
  const COLUMNS = [['name', 'Client'], ['currency', 'Currency'], ['invoiced', 'Invoiced'], ['paid', 'Paid'], ['outstanding', 'Outstanding'], ['overdue', 'Overdue'], ['oldestOverdueDays', 'Days overdue'], ['lastPayment', 'Last payment']];

  function tableHtml(overview) {
    const needle = overviewUi.search.trim().toLowerCase();
    const sorter = SORTERS[overviewUi.key] || SORTERS.name;
    const sign = overviewUi.dir === 'desc' ? -1 : 1;
    const sortOptions = COLUMNS.map(([key, label]) => ['asc', 'desc'].map(dir => `<option value="${key}:${dir}"${overviewUi.key === key && overviewUi.dir === dir ? ' selected' : ''}>${esc(label)} (${dir === 'asc' ? 'ascending' : 'descending'})</option>`).join('')).join('');
    const sortSelect = `<label class="ledger-sort-select">Sort by<select id="ledgerSortSelect" aria-label="Sort clients by" onchange="crmClientLedger.sortBy(this.value)">${sortOptions}</select></label>`;
    const rows = overview.rows
      .filter(r => !needle || r.name.toLowerCase().includes(needle))
      .slice().sort((a, b) => sign * sorter(a, b) || a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency));
    if (!overview.rows.length) return '<p class="sub">No invoices or payments yet. Clients appear here once they have an invoice or a recorded payment.</p>';
    const head = COLUMNS.map(([key, label]) => {
      const active = overviewUi.key === key;
      const arrow = active ? (overviewUi.dir === 'desc' ? ' ▼' : ' ▲') : '';
      return `<th aria-sort="${active ? (overviewUi.dir === 'desc' ? 'descending' : 'ascending') : 'none'}"><button type="button" class="linklike ledger-sort" onclick="crmClientLedger.sort('${key}')">${esc(label)}${arrow}</button></th>`;
    }).join('');
    const body = rows.map(r => `<tr class="ledger-row" tabindex="0" role="button" aria-label="Open statement for ${esc(r.name)} ${esc(r.currency)}" onclick="crmClientLedger.open('${esc(r.clientId)}','${esc(r.currency)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();crmClientLedger.open('${esc(r.clientId)}','${esc(r.currency)}')}">
        <td data-label="Client">${esc(r.name)}</td>
        <td data-label="Currency">${esc(r.currency)}</td>
        <td data-label="Invoiced" class="num">${esc(money(r.invoiced, r.currency))}</td>
        <td data-label="Paid" class="num">${esc(money(r.paid, r.currency))}</td>
        <td data-label="Outstanding" class="num">${esc(money(r.outstanding, r.currency))}</td>
        <td data-label="Overdue" class="num${r.overdue > 0 ? ' is-overdue' : ''}">${esc(money(r.overdue, r.currency))}</td>
        <td data-label="Days overdue" class="num${r.oldestOverdueDays > 60 ? ' is-overdue' : ''}">${r.oldestOverdueDays > 0 ? esc(r.oldestOverdueDays) : '—'}</td>
        <td data-label="Last payment">${esc(r.lastPayment || '—')}</td>
      </tr>`).join('') || '<tr><td colspan="8" class="sub">No clients match your search.</td></tr>';
    return `${sortSelect}<div class="outsourcing-report-scroll"><table class="outsourcing-report-table ledger-table ledger-overview-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function totalsHtml(overview) {
    const cards = ['INR', 'AED'].filter(c => overview.totals && overview.totals[c]).map(c => {
      const t = overview.totals[c];
      return `<div class="ledger-total ledger-total-${c}"><b>${c}</b><span>Invoiced ${esc(money(t.invoiced, c))}</span><span>Paid ${esc(money(t.paid, c))}</span><span>Outstanding ${esc(money(t.outstanding, c))}</span><span>Overdue ${esc(money(t.overdue, c))}</span></div>${agingHtml(t.aging, c)}`;
    });
    return cards.length ? `<div class="ledger-totals-grid">${cards.join('')}</div>` : '';
  }

  // The overview is computed once per page render and reused while the owner
  // types in the search box or changes the sort (the data does not change then).
  let overviewCache = null;
  const currentOverview = () => overviewCache || (overviewCache = engine.overview(db, engineOptions({})));

  function pageHtml() {
    overviewCache = null;
    const overview = currentOverview();
    return pageHeader('Client ledger.', '<button type="button" onclick="crmClientLedger.downloadOverviewExcel()">Download Excel</button>', 'What every client has been charged, has paid and still owes. Each currency is shown separately.')
      + `<section class="panel ledger-overview">${totalsHtml(overview)}
        <label class="ledger-search">Search clients<input type="search" id="ledgerSearch" value="${esc(overviewUi.search)}" placeholder="Client name" aria-label="Search clients" oninput="crmClientLedger.search(this.value)"></label>
        <div id="ledgerOverviewBody">${tableHtml(overview)}</div></section>`;
  }

  function refreshOverview() {
    const body = document.getElementById('ledgerOverviewBody');
    if (!body) { if (typeof render === 'function') render(); return; }
    body.innerHTML = tableHtml(currentOverview());
  }

  function search(value) { overviewUi.search = String(value || ''); refreshOverview(); }
  function sort(key) {
    if (!SORTERS[key]) return;
    if (overviewUi.key === key) overviewUi.dir = overviewUi.dir === 'asc' ? 'desc' : 'asc';
    else { overviewUi.key = key; overviewUi.dir = key === 'name' || key === 'currency' ? 'asc' : 'desc'; }
    refreshOverview();
  }

  function sortBy(value) {
    const [key, dir] = String(value || '').split(':');
    if (!SORTERS[key] || (dir !== 'asc' && dir !== 'desc')) return;
    overviewUi.key = key; overviewUi.dir = dir;
    refreshOverview();
  }

  function open(clientId, currency) {
    ui.clientId = clientId;
    ui.currency = currency === 'AED' ? 'AED' : 'INR';
    ui.from = ''; ui.to = ''; ui.preset = 'all';
    selectedClient = clientId;
    view = 'Clients';
    draft = null;
    render();
    const section = document.getElementById('clientLedger');
    if (section && typeof section.scrollIntoView === 'function') section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ----- navigation -----

  function addNavButton() {
    const nav = document.getElementById('nav');
    if (!nav || nav.querySelector('[title="' + VIEW + '"]')) return;
    const button = document.createElement('button');
    button.title = VIEW;
    button.className = view === VIEW ? 'active' : '';
    button.innerHTML = '<span class="nav-icon">&#8801;</span><span class="nav-label">' + VIEW + '</span>';
    button.onclick = () => window.nav(VIEW);
    const anchor = nav.querySelector('[title="Outsourced"]') || nav.querySelector('[title="Accounts"]');
    if (anchor && typeof anchor.after === 'function') anchor.after(button);
    else nav.append(button);
  }

  try {
    if (Array.isArray(HORIZONTAL_MORE_SECTIONS) && !HORIZONTAL_MORE_SECTIONS.includes(VIEW)) HORIZONTAL_MORE_SECTIONS.push(VIEW);
    if (Array.isArray(HORIZONTAL_MORE_GROUPS) && HORIZONTAL_MORE_GROUPS[1] && !HORIZONTAL_MORE_GROUPS[1].items.includes(VIEW)) HORIZONTAL_MORE_GROUPS[1].items.push(VIEW);
  } catch (error) { console.error('Client ledger More entry failed', error); }

  const afterRender = guarded(function () {
    if (view === VIEW && !draft) {
      const app = document.getElementById('app');
      if (app) app.innerHTML = pageHtml();
    } else if (view === 'Clients' && selectedClient && !draft) {
      renderClientSection();
    }
    addNavButton();
  });

  window.crmClientLedger = { open, set, preset, search, sort, sortBy, download, downloadOverviewExcel, downloadStatementExcel, sendWhatsApp, sendEmail, pdfFileName, state: () => ({ clientId: ui.clientId, currency: ui.currency, from: ui.from, to: ui.to }) };

  if (typeof window.render === 'function') {
    const renderBeforeLedger = window.render;
    window.render = function () {
      const result = renderBeforeLedger.apply(this, arguments);
      afterRender();
      return result;
    };
  }
})();
