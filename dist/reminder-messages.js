'use strict';
// Payment reminder messages (2026-12-07): pure text builder, no DOM.
// Builds a professional reminder for one client and one currency, listing every
// unpaid invoice with its balance and due date, the total due, how many days it
// is overdue, and how to pay. Wording follows the reminder stage: first,
// second, third, final notice. Before the due date it reads as a courtesy note.
(function (root) {
  const STAGE_ORDER = ['stage1', 'stage2', 'stage3', 'final'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Same defaults the invoice PDF prints when Settings has no bank details.
  const BANK_DEFAULTS = { account: 'ERIC RODGERS', accountNo: '50100486607332', ifsc: 'HDFC0000682', bank: 'HDFC Bank, ALAPPUZHA', upi: 'ericrodgers555@oksbi' };

  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const showDate = d => (isDate(d) ? +d.slice(8, 10) + ' ' + MONTHS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4) : '');
  const dayNo = d => Math.floor(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000);
  const daysBetween = (a, b) => (isDate(a) && isDate(b) ? dayNo(b) - dayNo(a) : 0);
  const money = (v, cur) => (cur === 'AED' ? 'AED ' : '₹') + (Number(v) || 0).toLocaleString(cur === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  // The most advanced stage among the invoices sets the tone of the whole message.
  const strongestStage = stages => STAGE_ORDER.slice().reverse().find(s => stages.includes(s)) || 'stage1';

  const OPENING = {
    courtesy: 'This is a courtesy reminder that the following payment is due soon.',
    stage1: 'I hope you are doing well. This is a friendly reminder that the following payment is now due.',
    stage2: 'We are following up on our earlier reminder about the payment below, which is still outstanding.',
    stage3: 'This is our third reminder about the outstanding payment below. We would appreciate it if this could be settled at the earliest.',
    final: 'This is a final notice regarding the outstanding payment below. Despite our previous reminders, it remains unpaid.'
  };
  const CLOSING = {
    courtesy: 'Kindly arrange the payment by the due date. If it has already been made, please ignore this message.',
    stage1: 'Kindly arrange the payment at your earliest convenience. If you have already paid, please share the payment reference so we can update our records.',
    stage2: 'Please arrange the payment or let us know the expected payment date. If it has already been made, kindly share the payment reference.',
    stage3: 'Please arrange the payment within the next 3 days, or contact us to discuss. If it has already been made, kindly share the payment reference.',
    final: 'Please settle the balance within 1 working day of this notice. If it remains unpaid, we may have to pause the ongoing services until the account is cleared. If you have already paid, please share the payment reference.'
  };
  const SUBJECT = { courtesy: 'Payment due soon', stage1: 'Payment reminder', stage2: 'Second payment reminder', stage3: 'Third payment reminder', final: 'Final notice: payment overdue' };

  // input: { clientName, contact, currency, invoices: [{ kind, number, date, due, total, paid, adjusted, balance, project, stage }],
  //          today, business: settings, channel: 'whatsapp' | 'email', senderName }
  function build(input) {
    const o = input || {};
    const cur = o.currency === 'AED' ? 'AED' : 'INR';
    const today = o.today;
    const invoices = (o.invoices || []).filter(i => Number(i.balance) > 0.005).slice().sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));
    if (!invoices.length) return null;
    const anyOverdue = invoices.some(i => isDate(i.due) && i.due < today);
    const tone = anyOverdue ? strongestStage(invoices.map(i => i.stage)) : 'courtesy';
    const wa = o.channel === 'whatsapp';
    const bold = t => (wa ? '*' + t + '*' : t);
    const total = Math.round(invoices.reduce((s, i) => s + Number(i.balance), 0) * 100) / 100;
    const b = { ...BANK_DEFAULTS, ...pickBank(o.business || {}) };
    const company = (o.business && o.business.name) || "Eric's Designs";
    const greetingName = String(o.contact || '').trim() || String(o.clientName || '').trim() || 'Sir/Madam';

    const lines = [];
    lines.push('Dear ' + greetingName + ',', '');
    lines.push(OPENING[tone], '');
    invoices.forEach(i => {
      const late = isDate(i.due) ? daysBetween(i.due, today) : 0;
      const when = !isDate(i.due) ? '' : late > 0 ? 'was due on ' + showDate(i.due) + ' (' + plural(late, 'day') + ' overdue)' : late === 0 ? 'is due today' : 'is due on ' + showDate(i.due);
      lines.push((wa ? '• ' : '- ') + bold((i.kind || 'Invoice') + ' ' + i.number) + (i.project ? ' · ' + i.project : '') + (isDate(i.date) ? ', dated ' + showDate(i.date) : ''));
      const amounts = ['Invoice amount ' + money(i.total, cur)];
      if (Number(i.paid) > 0.005) amounts.push('received ' + money(i.paid, cur));
      if (Number(i.adjusted) > 0.005) amounts.push('adjusted ' + money(i.adjusted, cur));
      amounts.push(bold('balance due ' + money(i.balance, cur)));
      lines.push('  ' + amounts.join(' · ') + (when ? ', ' + when : '') + '.');
    });
    lines.push('');
    lines.push(bold((invoices.length > 1 ? 'Total amount due: ' : 'Amount due: ') + money(total, cur)), '');
    if (cur === 'INR') {
      lines.push('Payment details:');
      [['Account name', b.account], ['Account number', b.accountNo], ['IFSC', b.ifsc], ['Bank', b.bank], ['UPI', b.upi]]
        .filter(([, v]) => String(v || '').trim()).forEach(([k, v]) => lines.push(k + ': ' + v));
      lines.push('');
    }
    lines.push(CLOSING[tone], '');
    lines.push('Thank you for your continued business.', '');
    lines.push('Warm regards,');
    if (o.senderName) lines.push(o.senderName);
    lines.push(company);
    const contactLine = [o.business && o.business.phone, o.business && o.business.email].filter(Boolean).join(' | ');
    if (contactLine) lines.push(contactLine);

    const numbers = invoices.map(i => i.number).join(', ');
    return {
      tone,
      total,
      currency: cur,
      // Plain ASCII currency in the subject: email headers may not carry the rupee sign.
      subject: SUBJECT[tone] + ' - ' + numbers + ' - ' + cur + ' ' + (Number(total) || 0).toLocaleString(cur === 'AED' ? 'en-AE' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      text: lines.join('\n')
    };
  }

  function pickBank(s) {
    const out = {};
    ['account', 'accountNo', 'ifsc', 'bank', 'upi'].forEach(k => { if (s[k] != null && String(s[k]).trim() !== '') out[k] = s[k]; });
    return out;
  }

  const api = { build, showDate, daysBetween, strongestStage, STAGE_ORDER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmReminderMessages = api;
})(typeof window !== 'undefined' ? window : globalThis);
