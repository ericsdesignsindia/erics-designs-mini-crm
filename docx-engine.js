'use strict';

/*
 * Word (.docx) engine. Pure, dependency-free, UMD (window.crmDocx in the browser).
 * Builds minimal WordprocessingML packages in a stored (uncompressed) ZIP so the
 * owner can open and edit client documents in Microsoft Word.
 *
 * Content mirrors the PDFs: labels and sections of createNativeDocumentPdf (crm.js)
 * for Quotation / Proforma / Invoice, the receipt layout of createPaymentReceiptPdf
 * (pdf-engine.js) for Receipt, and statement-pdf.js for the statement. Money uses the
 * same INR / AED labels as the PDFs. Client-facing only: line items read name,
 * description, qty, rate and rateText and nothing else (no provider, cost, commission,
 * internal notes, staff names); statement rows never print row.note.
 *
 *   zip(files)                                  -> Uint8Array
 *   documentDocx(record, type, {totalsFn, statusFn, profile, logo}) -> Uint8Array
 *   statementDocx(statement, {business, client, logo, profile, from, to, today}) -> Uint8Array
 *   logo = { bytes: Uint8Array, type: 'png' | 'jpeg', widthPx, heightPx }
 */
(function (root) {
  const num = v => Number(v) || 0;
  const utf8 = s => new TextEncoder().encode(s);

  // ---------- ZIP (stored) ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const DOS_TIME = 0;
    const DOS_DATE = (1 << 5) | 1; // 1980-01-01
    const entries = (files || []).map(f => {
      const data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      return { name: utf8(String(f.name)), data, crc: crc32(data), offset: 0 };
    });
    let size = 22;
    entries.forEach(e => { size += 30 + e.name.length + e.data.length + 46 + e.name.length; });
    const out = new Uint8Array(size);
    const view = new DataView(out.buffer);
    let p = 0;
    const u16 = v => { view.setUint16(p, v, true); p += 2; };
    const u32 = v => { view.setUint32(p, v >>> 0, true); p += 4; };
    const bytes = b => { out.set(b, p); p += b.length; };
    entries.forEach(e => {
      e.offset = p;
      u32(0x04034b50); u16(20); u16(0x0800); u16(0); u16(DOS_TIME); u16(DOS_DATE);
      u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0);
      bytes(e.name); bytes(e.data);
    });
    const cdStart = p;
    entries.forEach(e => {
      u32(0x02014b50); u16(20); u16(20); u16(0x0800); u16(0); u16(DOS_TIME); u16(DOS_DATE);
      u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0); u16(0);
      u16(0); u16(0); u32(0); u32(e.offset); bytes(e.name);
    });
    const cdSize = p - cdStart;
    u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length);
    u32(cdSize); u32(cdStart); u16(0);
    return out;
  }

  // ---------- XML helpers ----------
  // Keep only characters XML 1.0 allows: drops control characters and unpaired surrogates,
  // keeps valid pairs (emoji). Tabs become spaces; newlines survive for <w:br/>.
  function cleanText(value) {
    const s = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
    let out = '';
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { out += s[i] + s[i + 1]; i += 1; }
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        // unpaired low surrogate: drop
      } else if (c === 0xfffe || c === 0xffff || (c < 0x20 && c !== 0x0a)) {
        // not allowed in XML 1.0: drop
      } else out += s[i];
    }
    return out;
  }
  const esc = s => cleanText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const hex = (v, fallback) => (/^#?[0-9a-f]{6}$/i.test(String(v || '').trim()) ? String(v).trim().replace('#', '').toUpperCase() : fallback);

  const INK = '101D30', MUTED = '586778', LINE = 'CDCFC7', WHITE = 'FFFFFF';
  const A4_W = 11906, A4_H = 16838;

  function run(t, o) {
    const x = o || {};
    const sz = Math.round((x.size || 9.5) * 2);
    const props = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'
      + (x.bold ? '<w:b/>' : '') + (x.italic ? '<w:i/>' : '')
      + '<w:color w:val="' + (x.color || INK) + '"/>'
      + '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>';
    const body = cleanText(t).split('\n').map((l, i) => (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + esc(l) + '</w:t>').join('');
    return '<w:r><w:rPr>' + props + '</w:rPr>' + body + '</w:r>';
  }
  function para(runs, o) {
    const x = o || {};
    let ppr = '';
    if (x.keepNext) ppr += '<w:keepNext/>';
    if (x.borderBottom) ppr += '<w:pBdr><w:bottom w:val="single" w:sz="' + (x.borderSize || 6) + '" w:space="1" w:color="' + x.borderBottom + '"/></w:pBdr>';
    ppr += '<w:spacing w:before="' + (x.before || 0) + '" w:after="' + (x.after == null ? 40 : x.after) + '"/>';
    if (x.indent) ppr += '<w:ind w:left="' + x.indent + '"/>';
    if (x.align) ppr += '<w:jc w:val="' + x.align + '"/>';
    return '<w:p><w:pPr>' + ppr + '</w:pPr>' + (runs || '') + '</w:p>';
  }
  const text = (t, o) => para(run(t, o), o);

  // c: { w, paras (xml), fill, bottom, valign }
  function cell(c) {
    let pr = '<w:tcW w:w="' + c.w + '" w:type="dxa"/>';
    if (c.bottom) pr += '<w:tcBorders><w:bottom w:val="single" w:sz="4" w:space="0" w:color="' + c.bottom + '"/></w:tcBorders>';
    if (c.fill) pr += '<w:shd w:val="clear" w:color="auto" w:fill="' + c.fill + '"/>';
    pr += '<w:tcMar><w:top w:w="60" w:type="dxa"/><w:left w:w="70" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tcMar>';
    pr += '<w:vAlign w:val="' + (c.valign || 'top') + '"/>';
    return '<w:tc><w:tcPr>' + pr + '</w:tcPr>' + (c.paras || para('')) + '</w:tc>';
  }
  function table(widths, rows) {
    const total = widths.reduce((a, b) => a + b, 0);
    const tblPr = '<w:tblStyle w:val="TableNormal"/><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblLayout w:type="fixed"/>'
      + '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>';
    const grid = '<w:tblGrid>' + widths.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
    const trs = rows.map(r => '<w:tr><w:trPr><w:cantSplit/>' + (r.header ? '<w:tblHeader/>' : '') + '</w:trPr>' + r.cells.map(cell).join('') + '</w:tr>').join('');
    return '<w:tbl><w:tblPr>' + tblPr + '</w:tblPr>' + grid + trs + '</w:tbl>';
  }

  function logoXml(logo) {
    const w0 = num(logo.widthPx) || 300, h0 = num(logo.heightPx) || 100;
    const scale = Math.min(1, 260 / w0, 90 / h0);
    const cx = Math.round(w0 * scale * 9525), cy = Math.round(h0 * scale * 9525);
    return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/>'
      + '<wp:docPr id="1" name="Logo" descr="Logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
      + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
      + '<pic:nvPicPr><pic:cNvPr id="0" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>'
      + '<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
      + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
      + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }
  const hasLogo = logo => !!(logo && logo.bytes && logo.bytes.length);

  // ---------- package ----------
  function buildPackage(bodyXml, margin, logo) {
    const withLogo = hasLogo(logo);
    const ext = logo && logo.type === 'jpeg' ? 'jpeg' : 'png';
    const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
    const sect = '<w:sectPr><w:pgSz w:w="' + A4_W + '" w:h="' + A4_H + '"/>'
      + '<w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin + '" w:left="' + margin + '" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';
    const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const document = decl + '<w:document ' + ns + '><w:body>' + bodyXml + sect + '</w:body></w:document>';
    const styles = decl
      + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
      + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>'
      + '<w:pPrDefault><w:pPr><w:spacing w:after="40" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
      + '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
      + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
      + '</w:styles>';
    const contentTypes = decl
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + (withLogo ? '<Default Extension="' + ext + '" ContentType="image/' + ext + '"/>' : '')
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '</Types>';
    const rels = decl
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
    const docRels = decl
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + (withLogo ? '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.' + ext + '"/>' : '')
      + '</Relationships>';
    const files = [
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rels },
      { name: 'word/document.xml', data: document },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/_rels/document.xml.rels', data: docRels }
    ];
    if (withLogo) files.push({ name: 'word/media/logo.' + ext, data: logo.bytes });
    return zip(files);
  }

  // ---------- shared layout pieces ----------
  function layout(profile) {
    const mm = Math.max(12, Math.min(26, num(profile && profile.margin) || 18));
    const margin = Math.round(mm * 56.7);
    return { margin, width: A4_W - margin * 2 };
  }
  const DEFAULT_PROFILE = { title: '', accentColor: '#be9d4e', tableColor: '#1f2b1b', margin: 18, footerNote: '', footerSubnote: '' };

  function twoCol(width, leftParas, rightParas, valign) {
    const half = Math.round(width / 2);
    return table([half, width - half], [{ cells: [{ w: half, paras: leftParas, valign }, { w: width - half, paras: rightParas, valign }] }]);
  }

  function headerBlock(width, o) {
    const left = hasLogo(o.logo) ? para(logoXml(o.logo), { after: 0 }) : text(o.businessName, { bold: true, size: 15, after: 0 });
    const right = o.titleLines.map((l, i) => text(l.text, { ...l, align: 'right', after: i === 0 ? 60 : 20 })).join('');
    return twoCol(width, left, right, 'center') + para('', { after: 60, borderBottom: o.gold });
  }

  function sectionHeading(label, gold, before) {
    return text(label, { bold: true, size: 8.5, color: gold, before: before == null ? 160 : before, after: 60, keepNext: true });
  }
  const softRule = () => para('', { after: 40, borderBottom: LINE, borderSize: 4 });

  function footerBlock(profile, business, gold) {
    const b = business || {};
    const parts = [para('', { after: 60, borderBottom: gold })];
    if (profile.footerNote) parts.push(text(profile.footerNote, { italic: true, size: 9, after: 20 }));
    if (profile.footerSubnote) parts.push(text(profile.footerSubnote, { size: 8, after: 80 }));
    parts.push(text(String(b.name || "Eric's Designs"), { bold: true, size: 8, after: 10 }));
    if (b.address) parts.push(text(b.address, { size: 7.5, color: MUTED, after: 10 }));
    const contact = [b.phone, b.email].filter(Boolean).join('  |  ');
    if (contact) parts.push(text(contact, { size: 7.5, color: MUTED, after: 10 }));
    const line = [b.name || "Eric's Designs", b.address, b.tagline].filter(Boolean).join(' · ');
    parts.push(text(line, { size: 7, color: '505050', align: 'center', before: 80, after: 0 }));
    return parts.join('');
  }

  function termsBlock(heading, raw, gold) {
    const terms = cleanText(raw || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (!terms.length) return '';
    return sectionHeading(heading, gold, 200) + softRule()
      + terms.map(t => text('— ' + t.replace(/^[•-]\s*/, ''), { size: 8.5, color: MUTED, indent: 140, after: 40 })).join('');
  }

  function totalsTable(width, rows, gold) {
    const labelW = Math.round(width * 0.32), valueW = Math.round(width * 0.24), gap = width - labelW - valueW;
    return table([gap, labelW, valueW], rows.map(r => ({
      cells: [
        { w: gap, paras: para('', { after: 0 }) },
        { w: labelW, paras: text(r.label, { bold: r.strong, color: r.strong ? INK : MUTED, size: r.strong ? 10 : 9, after: 0 }), bottom: r.strong ? gold : null },
        { w: valueW, paras: text(r.value, { bold: r.strong, size: r.strong ? 10 : 9, align: 'right', after: 0 }), bottom: r.strong ? gold : null }
      ]
    })));
  }

  function dataTable(widths, headers, aligns, rows, tableColor) {
    const hdr = {
      header: true,
      cells: headers.map((h, i) => ({ w: widths[i], fill: tableColor, valign: 'center', paras: text(h, { bold: true, size: 7.5, color: WHITE, align: aligns[i], after: 0 }) }))
    };
    const body = rows.map(r => ({
      cells: r.map((c, i) => ({
        w: widths[i], bottom: LINE,
        paras: typeof c === 'string' ? text(c, { size: 9, align: aligns[i], after: 0 }) : c.paras
      }))
    }));
    return table(widths, [hdr].concat(body));
  }

  // Same labels and number formats as createNativeDocumentPdf: "INR 1,234.00" / "AED 1,234.00".
  function moneyFor(currency) {
    const locale = currency === 'AED' ? 'en-AE' : 'en-IN';
    const fmt = v => Number(v || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const money = v => { const n = num(v); return (n < 0 ? '-' : '') + currency + ' ' + fmt(Math.abs(n)); };
    return { fmt, money };
  }
  const rupeeClean = v => String(v == null ? '' : v).replace(/₹/g, 'INR ');

  // ---------- documents ----------
  function documentDocx(record, type, options) {
    const doc = record || {};
    const o = options || {};
    const kind = type === 'Final Invoice' ? 'Invoice' : (['Quotation', 'Proforma', 'Invoice', 'Receipt'].includes(type) ? type : 'Quotation');
    const profile = { ...DEFAULT_PROFILE, ...(o.profile || {}) };
    const { margin, width } = layout(profile);
    const gold = hex(profile.accentColor, 'BE9D4E');
    const tableColor = hex(profile.tableColor, '1F2B1B');
    const business = doc.business || {};
    const client = doc.client || {};
    const currency = doc.currency === 'AED' ? 'AED' : 'INR';
    const { fmt, money } = moneyFor(currency);
    const receipt = kind === 'Receipt', invoice = kind === 'Invoice', proforma = kind === 'Proforma';
    const voucher = receipt && doc.receiptKind === 'Payment voucher';
    const totalsFn = typeof o.totalsFn === 'function' ? o.totalsFn : () => ({});
    const state = typeof o.statusFn === 'function' ? o.statusFn(doc) : doc.status;
    const stateLabel = state === 'Draft' ? 'DRAFT' : state === 'Cancelled' ? 'CANCELLED' : '';

    const defaultTitle = receipt ? (voucher ? 'PAYMENT VOUCHER' : 'PAYMENT RECEIPT') : invoice ? 'INVOICE' : proforma ? 'PROFORMA INVOICE' : 'QUOTATION';
    const title = receipt ? defaultTitle : (profile.title || defaultTitle);
    const baseNumber = String(doc.number || '');
    const suffix = voucher ? ' VOUCHER' : ' RECEIPT';
    const number = receipt ? (baseNumber.endsWith(suffix) ? baseNumber : baseNumber + suffix) : baseNumber;

    const clientHeading = receipt ? (voucher ? 'PAID TO' : 'RECEIVED FROM') : invoice ? 'BILL TO' : proforma ? 'CUSTOMER' : 'PREPARED FOR';
    const serviceHeading = receipt ? (voucher ? 'PAYMENTS MADE' : 'PAYMENTS RECEIVED') : invoice ? 'SERVICES PROVIDED' : proforma ? 'SERVICES TO BE PROVIDED' : 'SERVICES QUOTED';
    const primaryDateLabel = invoice ? 'Issue date' : proforma ? 'Proforma date' : 'Prepared date';
    const dueDateLabel = invoice ? 'Due date' : proforma ? 'Payment due' : 'Valid until';
    const termsHeading = receipt ? (voucher ? 'VOUCHER NOTES' : 'RECEIPT NOTES') : invoice ? 'NOTES & PAYMENT TERMS' : proforma ? 'PROFORMA TERMS' : 'TERMS & CONDITIONS';

    const titleLines = [{ text: title, bold: true, size: 17 }, { text: number + (stateLabel ? ' · ' + stateLabel : ''), size: 8.5, color: MUTED }];
    if (proforma) titleLines.push({ text: 'NOT A FINAL TAX INVOICE', bold: true, size: 7.5, color: gold });
    if (invoice) titleLines.push({ text: 'PAYMENT STATUS · ' + String(state || 'Draft').toUpperCase(), bold: true, size: 7.5, color: gold });

    let body = headerBlock(width, { logo: o.logo, businessName: business.name || "Eric's Designs", titleLines, gold });

    const leftParas = text(clientHeading, { bold: true, size: 8.5, color: gold, after: 80 })
      + text(client.name || '—', { bold: true, size: 11, after: 40 })
      + [client.contact, client.address, client.phone].filter(Boolean).map(v => text(v, { after: 20 })).join('');
    const detailRows = receipt
      ? [[voucher ? 'Voucher date' : 'Receipt date', doc.date || '—'], ['Invoice', baseNumber || '—'], ['Currency', currency]]
      : [[primaryDateLabel, doc.date || '—'], [dueDateLabel, doc.due || '—'], [proforma ? 'Reference project' : 'Project', doc.project || '—'], ['Currency', currency]];
    const rightParas = text(proforma || voucher ? 'PAYMENT DETAILS' : receipt ? 'PAYMENT SUMMARY' : 'DETAILS', { bold: true, size: 8.5, color: gold, align: 'right', after: 80 })
      + detailRows.map(([k, v]) => text(k + ': ' + v, { align: 'right', after: 20 })).join('');
    body += twoCol(width, leftParas, rightParas);
    body += sectionHeading(serviceHeading, gold, 240);

    if (receipt) {
      const payments = doc.payments || [];
      const widths = voucher
        ? [Math.round(width * 0.18), Math.round(width * 0.32), Math.round(width * 0.25), 0]
        : [Math.round(width * 0.2), Math.round(width * 0.5), 0];
      widths[widths.length - 1] = width - widths.slice(0, -1).reduce((a, b) => a + b, 0);
      const headers = voucher ? ['DATE', 'INFO', 'METHOD', 'AMOUNT'] : ['DATE', 'REFERENCE / METHOD', 'AMOUNT'];
      const aligns = voucher ? ['left', 'left', 'left', 'right'] : ['left', 'left', 'right'];
      const rows = payments.length
        ? payments.map(p => (voucher
          ? [p.date || '-', p.info || 'Payment made', p.method || p.reference || '—', money(p.amount)]
          : [p.date || '-', p.reference || p.method || 'Payment received', money(p.amount)]))
        : [headers.map((_, i) => (i === 1 ? 'No payments recorded.' : ''))];
      body += dataTable(widths, headers, aligns, rows, tableColor);
      const paid = payments.reduce((a, p) => a + num(p.amount), 0);
      body += para('', { after: 60 }) + totalsTable(width, [{ label: voucher ? 'PAYMENT MADE' : 'PAYMENT RECEIVED', value: money(paid), strong: true }], gold);
    } else {
      const wNo = 560, wQty = 900, wRate = 1500, wAmt = 1600;
      const wDesc = width - wNo - wQty - wRate - wAmt;
      const rows = (doc.items || []).map((it, i) => [
        String(i + 1),
        { paras: text(it.name || '', { bold: true, size: 9, after: 20 }) + (it.description ? text(it.description, { size: 8, color: MUTED, after: 0 }) : '') },
        String(num(it.qty)),
        it.rateText ? rupeeClean(it.rateText) : fmt(it.rate),
        fmt(num(it.qty) * num(it.rate))
      ]);
      if (!rows.length) rows.push(['', 'No services recorded.', '', '', '']);
      body += dataTable([wNo, wDesc, wQty, wRate, wAmt], ['#', 'SERVICE / DESCRIPTION', 'QTY', 'RATE', 'AMOUNT'], ['left', 'left', 'right', 'right', 'right'], rows, tableColor);
      body += text('Tailored services are provided on request', { italic: true, align: 'right', before: 80, after: 100 });

      if (!(kind === 'Quotation' && doc.rateCard)) {
        const s = totalsFn(doc) || {};
        const trows = [{ label: 'Subtotal', value: money(s.subtotal) }];
        if (num(s.discount) > 0) trows.push({ label: 'Discount', value: '−' + money(s.discount) });
        trows.push({ label: 'GST / tax (' + num(doc.tax) + '%)', value: money(s.tax) });
        trows.push({ label: 'TOTAL', value: money(s.total), strong: true });
        if (invoice) {
          trows.push({ label: 'Paid', value: money(s.paid) });
          trows.push({ label: 'BALANCE DUE', value: money(s.balance), strong: true });
        }
        body += totalsTable(width, trows, gold);
      }

      if (invoice || proforma) {
        const pay = [['Account holder', business.account], ['Account number', business.accountNo], ['IFSC', business.ifsc], ['Bank / branch', business.bank], ['UPI ID', business.upi]].filter(([, v]) => v);
        if (pay.length) {
          body += sectionHeading('PAYMENT DETAILS', gold, 240) + softRule()
            + pay.map(([k, v]) => text(k + ': ' + v, { bold: true, size: 9, color: MUTED, after: 20 })).join('');
        }
      }
    }

    const termsRaw = receipt
      ? (doc.receiptNotes || doc.terms || (voucher ? 'This voucher confirms the payment made by Eric’s Designs.' : 'This receipt confirms the payments listed above.'))
      : doc.terms;
    body += termsBlock(termsHeading, termsRaw, gold);
    body += footerBlock(profile, business, gold);
    return buildPackage(body, margin, o.logo);
  }

  // ---------- statement ----------
  function statementDocx(statement, options) {
    const o = options || {};
    const st = statement || { currency: 'INR', opening: 0, rows: [], totals: { charged: 0, paid: 0, balance: 0 }, overdue: { amount: 0, since: '' } };
    const profile = { ...DEFAULT_PROFILE, footerNote: 'Thank you for choosing Eric’s Designs.', footerSubnote: 'We appreciate your business.', ...(o.profile || {}) };
    const { margin, width } = layout(profile);
    const gold = hex(profile.accentColor, 'BE9D4E');
    const tableColor = hex(profile.tableColor, '1F2B1B');
    const business = o.business || {};
    const client = o.client || {};
    const currency = st.currency === 'AED' ? 'AED' : 'INR';
    const { money } = moneyFor(currency);

    let body = headerBlock(width, {
      logo: o.logo, businessName: business.name || "Eric's Designs", gold,
      titleLines: [{ text: 'STATEMENT OF ACCOUNT', bold: true, size: 17 }, { text: currency + ' statement', size: 8.5, color: MUTED }]
    });
    const leftParas = text('STATEMENT FOR', { bold: true, size: 8.5, color: gold, after: 80 })
      + text(client.name || '-', { bold: true, size: 11, after: 40 })
      + [client.contact, client.address, client.phone].filter(Boolean).map(v => text(v, { after: 20 })).join('');
    const period = o.from || o.to ? (o.from || 'Start') + ' to ' + (o.to || o.today || 'today') : 'All dates';
    const rightParas = text('DETAILS', { bold: true, size: 8.5, color: gold, align: 'right', after: 80 })
      + [['Statement date', o.today || ''], ['Period', period], ['Currency', currency]].map(([k, v]) => text(k + ': ' + v, { align: 'right', after: 20 })).join('');
    body += twoCol(width, leftParas, rightParas);
    body += para('', { after: 120 });

    const wDate = 1250, wDoc = 1400, wCh = 1500, wPd = 1500, wBal = 1600;
    const widths = [wDate, wDoc, width - wDate - wDoc - wCh - wPd - wBal, wCh, wPd, wBal];
    const rows = [['', '', 'Opening balance', '', '', money(st.opening)]];
    (st.rows || []).forEach(r => rows.push([
      r.date || '', r.number || '', String(r.details || '') + (r.overdue ? ' (overdue)' : ''),
      r.charged ? money(r.charged) : '', r.paid ? money(r.paid) : '', money(r.balance)
    ]));
    if (!(st.rows || []).length) rows.push(['', '', 'No transactions in this period.', '', '', '']);
    body += dataTable(widths, ['DATE', 'DOCUMENT', 'DETAILS', 'CHARGED', 'PAID', 'BALANCE'], ['left', 'left', 'left', 'right', 'right', 'right'], rows, tableColor);

    const t = st.totals || { charged: 0, paid: 0, balance: 0 };
    body += para('', { after: 80, borderBottom: gold });
    body += totalsTable(width, [
      { label: 'Total charged', value: money(t.charged) },
      { label: 'Total paid', value: money(t.paid) },
      { label: 'Total balance due', value: money(t.balance), strong: true }
    ], gold);
    const od = st.overdue || { amount: 0, since: '' };
    if (num(od.amount) > 0) {
      body += text('Overdue: ' + money(od.amount) + (od.since ? ' (oldest due ' + od.since + ')' : ''), { bold: true, color: gold, align: 'right', before: 100, after: 60 });
    }
    body += footerBlock(profile, business, gold);
    return buildPackage(body, margin, o.logo);
  }

  const api = { zip, documentDocx, statementDocx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmDocx = api;
})(typeof window !== 'undefined' ? window : globalThis);
