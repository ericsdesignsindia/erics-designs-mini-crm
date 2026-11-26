'use strict';

/*
 * Download Word buttons (Task 6).
 *  - Adds "Download Word" next to every "Download PDF" button that calls
 *    downloadDocumentPdf('<id>'), next to the payment receipt PDF buttons, next to the
 *    live preview download button and next to the statement "Download PDF".
 *  - Word follows the LIVE PDF (pdf-engine.js): records are passed to crmDocx exactly as
 *    pdf-engine's file() receives them (document as stored, receipt built the way
 *    transaction-receipts.js builds it, logo ./assets/reference-document-logo.png).
 *    pdf-engine.js does not export its helpers, so the few lines needed are mirrored here.
 *  - The statement follows statement-pdf.js and the logo client-ledger.js loads.
 * Buttons live in dialogs and re-rendered panels, so a MutationObserver plus the render
 * wrapper decorate them; a marker attribute keeps it to one Word button per PDF button.
 */
(function () {
  if (window.__wordExportInstalled) return;
  window.__wordExportInstalled = true;

  const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const MARK = 'data-word-export';
  const DOC_LOGO = './assets/reference-document-logo.png';
  const STATEMENT_LOGO = './assets/pdf-quotation-logo-clean.png';

  const say = message => { try { if (typeof toast === 'function') toast(message); } catch (error) { /* toast is optional */ } };
  const engine = () => {
    if (!window.crmDocx) throw new Error('Word export is not available. Please reload the CRM.');
    return window.crmDocx;
  };

  // ----- logo (raw bytes + natural size read from the file header) -----

  function pngSize(bytes) {
    const sig = [0x89, 0x50, 0x4e, 0x47];
    if (bytes.length < 24 || sig.some((v, i) => bytes[i] !== v)) return null;
    const read = at => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
    return { type: 'png', widthPx: read(16), heightPx: read(20) };
  }
  function jpegSize(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) { at += 1; continue; }
      const marker = bytes[at + 1];
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
      const length = (bytes[at + 2] << 8) | bytes[at + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'jpeg', heightPx: (bytes[at + 5] << 8) | bytes[at + 6], widthPx: (bytes[at + 7] << 8) | bytes[at + 8] };
      }
      at += 2 + length;
    }
    return null;
  }
  // Engine wants type 'png' or 'jpeg' (never 'jpg').
  function logoFromBytes(bytes) {
    const size = pngSize(bytes) || jpegSize(bytes);
    if (!size || !size.widthPx || !size.heightPx) return null;
    return { bytes, type: size.type, widthPx: size.widthPx, heightPx: size.heightPx };
  }
  async function loadLogo(path) {
    try {
      const response = await fetch(path, { cache: 'no-store' });
      if (!response.ok) return null;
      return logoFromBytes(new Uint8Array(await response.arrayBuffer()));
    } catch (error) { return null; }
  }

  // ----- file names and saving -----

  const WIN_FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/g;
  function safeName(value) { return String(value == null ? '' : value).replace(WIN_FORBIDDEN, ' ').replace(/\s+/g, ' ').trim(); }
  function fileName(number, clientName, suffix) {
    const parts = [safeName(number) || 'Document'];
    if (suffix) parts.push(suffix);
    const client = safeName(clientName);
    if (client) parts.push(client);
    return parts.join(' ') + '.docx';
  }
  function saveWord(bytes, name) {
    const blob = new Blob([bytes], { type: WORD_MIME });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    link.style.display = 'none';
    window.document.body.appendChild(link);
    link.click();
    setTimeout(() => { if (link.remove) link.remove(); URL.revokeObjectURL(url); }, 3000);
  }

  // ----- documents and receipts -----

  const typeOf = value => (value === 'Final Invoice' ? 'Invoice' : (value === 'Invoice' || value === 'Proforma' || value === 'Quotation') ? value : 'Quotation');
  const findDoc = id => (db.documents || []).find(item => item && item.id === id);
  const clientName = record => (record && record.client && record.client.name) || '';
  // Same snapshot refresh downloadDocumentPdf runs first.
  function beforeAction() {
    return typeof refreshClientSnapshotsBeforeDocumentAction === 'function' ? refreshClientSnapshotsBeforeDocumentAction() !== false : true;
  }
  const livePreview = () => (typeof previewDoc !== 'undefined' && previewDoc) || null;

  // usePreview: the live preview button exports what the preview shows (a draft may hold unsaved edits).
  async function downloadDocumentWord(id, usePreview) {
    try {
      const preview = livePreview();
      let record = usePreview && preview && preview.id === id ? preview : findDoc(id);
      if (!record && preview && preview.id === id) record = preview;
      if (!record) { say('Document not found.'); return; }
      if (!beforeAction()) return;
      if (!(usePreview && record === preview)) record = findDoc(id) || record;
      say('Creating Word file…');
      const type = typeOf(record.type);
      const logo = await loadLogo(DOC_LOGO);
      const bytes = engine().documentDocx(record, type, logo ? { logo } : {});
      saveWord(bytes, fileName(record.number, clientName(record)));
      say('Word file downloaded.');
    } catch (error) {
      console.error('Word export error', error);
      say((error && error.message) || 'Could not create the Word file.');
    }
  }

  // Mirrors transaction-receipts.js downloadPaymentReceiptPdf (the live handler).
  function receiptRecord(invoice) {
    const notes = invoice.type === 'Proforma'
      ? 'This receipt confirms the advance payment received against the proforma invoice.'
      : 'This receipt confirms the payment received.';
    return { ...invoice, receiptNotes: notes };
  }
  async function downloadReceiptWord(invoiceId) {
    try {
      const preview = livePreview();
      let record = preview && preview.id === invoiceId && Array.isArray(preview.payments) && preview.payments.length ? preview : null;
      if (!record && invoiceId) record = findDoc(invoiceId);
      if (!record && !invoiceId) record = preview;
      if (!record) { say('Document not found.'); return; }
      if (!Array.isArray(record.payments) || !record.payments.length) { say('Record a payment before creating a receipt.'); return; }
      say('Creating Word file…');
      const logo = await loadLogo(DOC_LOGO);
      const bytes = engine().documentDocx({ ...receiptRecord(record), type: 'Receipt' }, 'Receipt', logo ? { logo } : {});
      saveWord(bytes, fileName(record.number, clientName(record), 'Receipt'));
      say('Word file downloaded.');
    } catch (error) {
      console.error('Word export error', error);
      say((error && error.message) || 'Could not create the Word file.');
    }
  }

  // ----- statement -----

  async function downloadStatementWord(clientId) {
    try {
      const ledger = window.crmClientLedger, calc = window.crmLedger;
      const client = (db.clients || []).find(item => item.id === clientId);
      if (!ledger || typeof ledger.state !== 'function' || !calc || !client) { say('Statement not found.'); return; }
      say('Creating Word file…');
      const ui = ledger.state();
      const statement = calc.clientStatement(db, clientId, { totalsFn: totals, statusFn: status, today: today(), currency: ui.currency, from: ui.from, to: ui.to });
      const logo = await loadLogo(STATEMENT_LOGO);
      const bytes = engine().statementDocx(statement, {
        business: db.settings || {}, client, logo: logo || undefined,
        profile: typeof getPdfProfile === 'function' ? getPdfProfile('Invoice') : undefined,
        from: ui.from, to: ui.to, today: today()
      });
      saveWord(bytes, ledger.pdfFileName(client.name, statement.currency, ui.to).replace(/\.pdf$/i, '.docx'));
      say('Word file downloaded.');
    } catch (error) {
      console.error('Statement Word error', error);
      say((error && error.message) || 'Could not create the statement Word file.');
    }
  }

  // ----- buttons -----

  const jsString = value => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  function makeButton(call, source) {
    const button = window.document.createElement('button');
    const siblingClass = source && typeof source.getAttribute === 'function' ? String(source.getAttribute('class') || '') : '';
    const wordClass = siblingClass.split(/\s+/).filter(name => name && name !== 'primary').join(' ');
    if (wordClass) button.className = wordClass;
    button.setAttribute('type', 'button');
    button.setAttribute(MARK, '1');
    button.setAttribute('onclick', call);
    button.textContent = 'Download Word';
    return button;
  }
  function hasWordNeighbor(button) {
    const next = button.nextElementSibling;
    return Boolean(next && next.getAttribute && next.getAttribute(MARK));
  }
  function addAfter(button, call) {
    if (hasWordNeighbor(button)) return;
    button.after(makeButton(call, button));
  }

  function decorate(rootNode) {
    const scope = rootNode || window.document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    const preview = livePreview();
    scope.querySelectorAll('button').forEach(button => {
      const handler = button.getAttribute('onclick') || '';
      let match = /^\s*downloadDocumentPdf\(\s*'((?:[^'\\]|\\.)*)'\s*\)/.exec(handler);
      if (match) { addAfter(button, `downloadDocumentWord('${match[1]}')`); return; }
      if (/^\s*downloadPaymentReceiptPdf\(\s*\)/.test(handler)) {
        addAfter(button, `downloadReceiptWord('${preview && preview.id ? jsString(preview.id) : ''}')`);
        return;
      }
      if (button.id === 'nativePreviewDownload' && preview && preview.id) {
        const dialog = button.closest ? button.closest('dialog') : null;
        const title = dialog && dialog.querySelector ? dialog.querySelector('strong') : null;
        const receipt = /payment receipt/i.test((title && title.textContent) || '');
        addAfter(button, receipt ? `downloadReceiptWord('${jsString(preview.id)}')` : `downloadDocumentWord('${jsString(preview.id)}', true)`);
        return;
      }
      if (button.classList && button.classList.contains('ledger-download')) {
        match = /download\(\s*'((?:[^'\\]|\\.)*)'/.exec(handler);
        if (match) addAfter(button, `crmClientLedger.downloadWord('${match[1]}')`);
      }
    });
  }

  const safeDecorate = rootNode => { try { decorate(rootNode); } catch (error) { console.error('Word buttons failed', error); } };

  window.downloadDocumentWord = downloadDocumentWord;
  window.downloadReceiptWord = downloadReceiptWord;
  if (window.crmClientLedger) window.crmClientLedger.downloadWord = downloadStatementWord;
  window.crmWordExport = { decorate, fileName, logoFromBytes, downloadStatementWord };

  if (typeof window.render === 'function') {
    const renderBeforeWord = window.render;
    window.render = function () {
      const result = renderBeforeWord.apply(this, arguments);
      safeDecorate(window.document);
      return result;
    };
  }
  if (typeof MutationObserver === 'function' && window.document && window.document.body) {
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      setTimeout(() => { queued = false; safeDecorate(window.document); }, 0);
    }).observe(window.document.body, { childList: true, subtree: true });
  }
  safeDecorate(window.document);
})();
