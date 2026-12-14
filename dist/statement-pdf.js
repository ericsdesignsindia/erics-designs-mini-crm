'use strict';

/*
 * Client statement of account PDF. Same letterhead look as the invoice PDF
 * (createNativeDocumentPdf in crm.js): logo, title block, client block, gold
 * rules, dark table header, INR / AED money labels (jsPDF fonts lack the
 * rupee glyph). Client-facing: only reads date, number, details, charged,
 * paid, balance and the overdue flag from each row. Never prints row notes,
 * providers, commission or anything else.
 *
 * createStatementPdf(statement, { business, client, jsPDF, logo, profile, from, to, today })
 *   statement = crmLedger.clientStatement(...) result
 *   logo      = optional PNG data URL
 *   profile   = optional { accentColor, tableColor, margin, logoWidth, logoHeight, footerNote, footerSubnote } (getPdfProfile('Invoice'))
 *   returns a File (Blob with .name when File is unavailable)
 */
(function (root) {
  const DEFAULT_PROFILE = {
    accentColor: '#be9d4e', tableColor: '#1f2b1b', margin: 18, logoWidth: 105, logoHeight: 21,
    footerNote: 'Thank you for choosing Eric’s Designs.', footerSubnote: 'We appreciate your business.'
  };
  const num = v => Number(v) || 0;

  function colour(hex, fallback) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return fallback;
    return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  }

  async function createStatementPdf(statement, options) {
    const o = options || {};
    const jsPDF = o.jsPDF;
    if (typeof jsPDF !== 'function') throw new Error('PDF library unavailable');
    const st = statement || { currency: 'INR', opening: 0, rows: [], totals: { charged: 0, paid: 0, balance: 0 }, overdue: { amount: 0, since: '' } };
    const profile = { ...DEFAULT_PROFILE, ...(o.profile || {}) };
    const business = o.business || {};
    const client = o.client || {};
    const currency = st.currency === 'AED' ? 'AED' : 'INR';
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const margin = Math.max(12, Math.min(26, num(profile.margin) || 18));
    const pageWidth = 210;
    const right = pageWidth - margin;
    const contentWidth = pageWidth - margin * 2;
    const gold = colour(profile.accentColor, [190, 157, 78]);
    const tableInk = colour(profile.tableColor, [31, 43, 27]);
    const ink = [16, 29, 48];
    const muted = [88, 103, 120];
    const line = [205, 207, 199];
    const locale = currency === 'AED' ? 'en-AE' : 'en-IN';
    const money = v => {
      const n = num(v);
      const body = Math.abs(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return (n < 0 ? '-' : '') + currency + ' ' + body;
    };
    // jsPDF's built-in fonts lack these glyphs and print them as a replacement mark; use plain equivalents.
    const clean = v => String(v == null ? '' : v).replace(/₹/g, 'INR ').replace(/[·•–—−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
      .replace(/[●▪◦■□○◆◇▸▹►▶‣⁃∙⦁➤➢➔]/g, '-').replace(/[→⇒⟶]/g, '->').replace(/[✓✔☑]/g, 'v')
      .replace(/[^\n\t\x20-\x7e\xa0-\xff]/gu, '') // the built-in font only knows Latin-1 here
      .replace(/[ \t]{2,}/g, ' ').trim();
    const text = (value, x, y, size = 9, style = 'normal', align = 'left', color = ink) => {
      pdf.setFont('helvetica', style); pdf.setFontSize(size); pdf.setTextColor(...color);
      pdf.text(Array.isArray(value) ? value.map(clean) : clean(value), x, y, { align });
    };
    const rule = y => { pdf.setDrawColor(...gold); pdf.setLineWidth(0.4); pdf.line(margin, y, right, y); };
    const softRule = y => { pdf.setDrawColor(...line); pdf.setLineWidth(0.25); pdf.line(margin, y, right, y); };

    let y = 18;
    if (o.logo) { try { pdf.addImage(o.logo, 'PNG', margin, y + 2, profile.logoWidth, profile.logoHeight); } catch (error) { /* logo is optional */ } }
    text('STATEMENT OF ACCOUNT', right, y + 10, 17, 'bold', 'right');
    text(currency + ' statement', right, y + 17, 8.5, 'normal', 'right', muted);
    y = 55; rule(y); y += 13;
    text('STATEMENT FOR', margin, y, 8.5, 'bold', 'left', gold);
    text('DETAILS', right, y, 8.5, 'bold', 'right', gold);
    const nameLines = pdf.splitTextToSize(clean(client.name || '-'), 90).slice(0, 3);
    nameLines.forEach((l, i) => text(l, margin, y + 12 + i * 5, 11, 'bold'));
    const nameExtra = (nameLines.length - 1) * 5;
    let detailY = y + 18 + nameExtra;
    [client.contact, client.address, client.phone].filter(Boolean).forEach(v => {
      pdf.splitTextToSize(clean(v), 80).slice(0, 2).forEach(l => { text(l, margin, detailY, 9); detailY += 4; });
      detailY += 1;
    });
    const period = o.from || o.to ? (o.from || 'Start') + ' to ' + (o.to || o.today || 'today') : 'All dates';
    [['Statement date', o.today || ''], ['Period', period], ['Currency', currency]].forEach(([k, v], i) => text(k + ': ' + v, right, y + 12 + i * 5, 9, 'normal', 'right'));
    y += 40 + nameExtra;

    const cols = {
      date: margin + 2, doc: margin + 22, details: margin + 46,
      charged: right - 54, paid: right - 28, balance: right - 2
    };
    const detailsWidth = cols.charged - 26 - cols.details;
    const head = () => {
      pdf.setFillColor(...tableInk); pdf.rect(margin, y, contentWidth, 10, 'F');
      const w = [255, 255, 255];
      text('DATE', cols.date, y + 6.4, 7.5, 'bold', 'left', w);
      text('DOCUMENT', cols.doc, y + 6.4, 7.5, 'bold', 'left', w);
      text('DETAILS', cols.details, y + 6.4, 7.5, 'bold', 'left', w);
      text('CHARGED', cols.charged, y + 6.4, 7.5, 'bold', 'right', w);
      text('PAID', cols.paid, y + 6.4, 7.5, 'bold', 'right', w);
      text('BALANCE', cols.balance, y + 6.4, 7.5, 'bold', 'right', w);
      y += 14;
    };
    const ensure = height => { if (y + height > 262) { pdf.addPage(); y = 20; head(); } };
    head();

    // A negative balance is money held for the client: show it as credit, never with a minus sign.
    const bal = v => (num(v) < -0.005 ? money(-num(v)) + ' Cr' : money(Math.abs(num(v)) <= 0.005 ? 0 : v));
    const row = (r, opts) => {
      const detailLines = pdf.splitTextToSize(clean(r.details), detailsWidth);
      const h = Math.max(8, detailLines.length * 3.8 + 4);
      ensure(h);
      const style = opts && opts.bold ? 'bold' : 'normal';
      text(r.date || '', cols.date, y + 3.5, 8, style);
      text(r.number || '', cols.doc, y + 3.5, 8, style);
      text(detailLines, cols.details, y + 3.5, 8, style);
      if (r.charged) text(money(r.charged), cols.charged, y + 3.5, 8, style, 'right');
      if (r.paid) text(money(r.paid), cols.paid, y + 3.5, 8, style, 'right');
      text(bal(r.balance), cols.balance, y + 3.5, 8, 'bold', 'right');
      softRule(y + h - 1);
      y += h + 1;
    };

    row({ date: '', number: '', details: 'Opening balance', charged: 0, paid: 0, balance: st.opening }, { bold: true });
    (st.rows || []).forEach(r => row({
      date: r.date, number: r.number,
      details: String(r.details || '') + (r.overdue ? ' (overdue' + (r.daysOverdue ? ' ' + r.daysOverdue + (r.daysOverdue === 1 ? ' day' : ' days') : '') + ')' : ''),
      charged: r.charged, paid: num(r.paid) || num(r.adjusted), balance: r.balance
    }));
    if (!(st.rows || []).length) {
      ensure(8); text('No transactions in this period.', cols.details, y + 3.5, 8, 'italic', 'left', muted); y += 9;
    }

    const totals = st.totals || { charged: 0, paid: 0, balance: 0 };
    ensure(34);
    y += 4; rule(y); y += 8;
    [['Total charged', money(totals.charged)], ['Total paid', money(totals.paid)]].concat(num(totals.adjusted) > 0 ? [['TDS & adjustments', money(totals.adjusted)]] : []).forEach(([k, v]) => {
      text(k, 135, y, 8.5, 'normal', 'left', muted); text(v, right, y, 8.5, 'normal', 'right'); y += 5.5;
    });
    text(num(totals.balance) < -0.005 ? 'Credit balance' : 'Total balance due', 135, y + 1, 9, 'bold'); text(bal(totals.balance), right, y + 1, 9, 'bold', 'right'); y += 9;
    const od = st.overdue || { amount: 0, since: '' };
    if (num(od.amount) > 0) {
      text('Overdue as of ' + (o.today || '') + ': ' + money(od.amount) + (od.since ? ' (oldest due ' + od.since + ')' : ''), right, y, 8.5, 'bold', 'right', gold);
      y += 6;
    }

    if (y + 20 > 262) { pdf.addPage(); y = 20; }
    const footerY = Math.max(267, y + 14);
    text(profile.footerNote, margin, footerY - 13, 9, 'italic');
    text(profile.footerSubnote, margin, footerY - 8, 8);
    text(String(business.name || "Eric's Designs"), margin, footerY, 8, 'bold');
    text(business.address || '', margin, footerY + 5, 7.5);
    text((business.phone || '') + '  |  ' + (business.email || ''), margin, footerY + 10, 7.5);
    rule(286);
    text((business.name || "Eric's Designs") + ' · ' + (business.address || '') + ' · ' + (business.tagline || ''), pageWidth / 2, 291, 7, 'normal', 'center', [80, 80, 80]);

    const pages = typeof pdf.getNumberOfPages === 'function' ? pdf.getNumberOfPages() : 1;
    if (pages > 1 && typeof pdf.setPage === 'function') {
      for (let p = 1; p <= pages; p += 1) { pdf.setPage(p); text('Page ' + p + ' of ' + pages, right, 295, 7, 'normal', 'right', muted); }
    }

    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    const name = 'Statement-' + currency + '-' + stamp + '.pdf';
    const blob = pdf.output('blob');
    if (typeof File !== 'undefined') return new File([blob], name, { type: 'application/pdf' });
    blob.name = name;
    return blob;
  }

  const api = { createStatementPdf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.crmStatementPdf = api; root.createStatementPdf = createStatementPdf; }
})(typeof window !== 'undefined' ? window : globalThis);
