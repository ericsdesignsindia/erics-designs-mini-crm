'use strict';
// What a staff login may change in the shared workspace (2026-11-28).
// Staff do daily work: clients, leads, quotations, proformas, invoices,
// payments, tasks, projects. Owner-only areas must stay exactly as they are,
// documents and clients can never be deleted by staff, and one save may not
// remove many records at once.

// Top-level workspace keys only an owner may change.
const OWNER_ONLY_KEYS = [
  'settings', 'accounts', 'employees', 'vendorBills', 'budgets', 'recurringExpenses',
  'openingBalances', 'reconciliation', 'businessRules', 'automationRules',
  'pdfTemplateDesign', 'pdfTemplateDesignVersion', 'marketingAccounts'
];
// Collections whose records staff may never delete.
const NO_DELETE = ['documents', 'clients'];
// Rolling logs that trim themselves; removals there are normal.
const SELF_TRIMMING = ['activity', 'emailLog'];
const MAX_REMOVED_PER_SAVE = 5;

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}

function ids(list) {
  return new Set((Array.isArray(list) ? list : []).map(item => item && item.id).filter(Boolean));
}

const LABELS = {
  settings: 'Settings', accounts: 'Accounts (income, expenses and owner payouts)', employees: 'HR',
  vendorBills: 'bills', budgets: 'budgets', recurringExpenses: 'recurring expenses',
  openingBalances: 'opening balances', reconciliation: 'bank reconciliation', businessRules: 'business rules',
  automationRules: 'automations', pdfTemplateDesign: 'PDF designs', pdfTemplateDesignVersion: 'PDF designs',
  marketingAccounts: 'marketing accounts', documents: 'documents', clients: 'clients'
};

// Returns null when allowed, otherwise a message for the staff member.
function checkStaffChange(before, after) {
  const prev = before && typeof before === 'object' ? before : {};
  const next = after && typeof after === 'object' ? after : {};
  for (const key of OWNER_ONLY_KEYS) {
    if (stable(prev[key]) !== stable(next[key])) return `Only the owner can change ${LABELS[key] || key}.`;
  }
  for (const key of NO_DELETE) {
    const kept = ids(next[key]);
    for (const id of ids(prev[key])) if (!kept.has(id)) return `Only the owner can delete ${LABELS[key]}.`;
  }
  let removed = 0;
  for (const key of Object.keys(prev)) {
    if (SELF_TRIMMING.includes(key) || !Array.isArray(prev[key])) continue;
    if (!Array.isArray(next[key])) return `Only the owner can remove the ${key} list.`;
    const kept = ids(next[key]);
    for (const id of ids(prev[key])) if (!kept.has(id)) removed += 1;
  }
  if (removed > MAX_REMOVED_PER_SAVE) return `Staff can remove at most ${MAX_REMOVED_PER_SAVE} records in one save. Ask the owner.`;
  return null;
}

// Single-record API routes: is this resource owner-only for staff?
function staffMayWriteResource(resource, method) {
  if (OWNER_ONLY_KEYS.includes(resource)) return false;
  if (method === 'DELETE' && NO_DELETE.includes(resource)) return false;
  return true;
}

module.exports = { checkStaffChange, staffMayWriteResource, OWNER_ONLY_KEYS, NO_DELETE, MAX_REMOVED_PER_SAVE };
