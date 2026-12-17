'use strict';
// Owner payouts (2026-12-17): pure rules, no DOM.
//
// Money paid to the owners (Tanishka and Eric) is profit taken out, not a business expense, so it
// is kept out of profit. A payment is an owner payout when:
//   - it is flagged ownerPayment, or its category is "Owner distribution";
//   - it pays a team member who is an owner: flagged owner, an owner-type role (owner, founder,
//     co-founder, proprietor, managing partner), or named Tanishka / Eric;
//   - it pays a vendor bill whose vendor is exactly an owner's name (an owner ticked as an
//     outsourced provider), so the payout never lands as an outsourced-services expense;
//   - older manual notes name an owner after "Employee payment ·" or "Owner ·" (kept as before).
(function (root) {
  const OWNER_ROLE = /\b(owner|founder|co-?founder|proprietor|managing partner)\b/i;
  const isOwnerName = value => /(^|[^a-z])(tanishka|erics?)(?=$|[^a-z])/i.test(String(value || '').toLowerCase());
  const clean = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();

  function ownerPeople(state) {
    return ((state && state.employees) || []).filter(p => p && (p.owner === true || OWNER_ROLE.test(String(p.role || '')) || isOwnerName(p.name)));
  }

  function isOwnerVendorName(state, name) {
    const wanted = clean(name);
    return !!wanted && ownerPeople(state).some(p => clean(p.name) === wanted);
  }

  function isOwnerPayment(entry, state) {
    if (!entry) return false;
    if (entry.ownerPayment === true || entry.category === 'Owner distribution') return true;
    const owners = ownerPeople(state);
    if (entry.employeeId && owners.some(p => p.id === entry.employeeId)) return true;
    if (entry.vendorBillId) {
      const bill = ((state && state.vendorBills) || []).find(b => b && b.id === entry.vendorBillId);
      return !!bill && isOwnerVendorName(state, bill.vendor);
    }
    const employee = ((state && state.employees) || []).find(p => p && p.id === entry.employeeId);
    if ([employee && employee.name, entry.employeeName, entry.payee, entry.recipient, entry.counterparty].some(isOwnerName)) return true;
    const note = String(entry.note || '');
    return /^employee payment\s*[·:-]\s*(?:mr\.?\s*)?(?:tanishka|erics?)(?=$|\s|[·,:-])/i.test(note)
      || /\b(?:profit distribution|owner payment|owner)\s*[·:-]\s*(?:mr\.?\s*)?(?:tanishka|erics?)(?=$|\s|[·,:-])/i.test(note);
  }

  const api = { isOwnerName, ownerPeople, isOwnerVendorName, isOwnerPayment };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.crmOwnerRules = api;
  // Let manual entries pick the owner category directly.
  if (root && typeof financeCategories !== 'undefined' && Array.isArray(financeCategories) && !financeCategories.includes('Owner distribution')) {
    financeCategories.push('Owner distribution');
  }
})(typeof window !== 'undefined' ? window : null);
