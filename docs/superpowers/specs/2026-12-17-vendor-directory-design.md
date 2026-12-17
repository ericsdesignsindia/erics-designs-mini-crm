# Vendor directory — design (2026-12-17)

## Why
Vendor names are typed by hand in four places: outsourced lines (Gudhal, Eric Rodgers), vendor bills,
subscriptions (Claude Anthropic) and provider payment terms. There is nowhere to keep a vendor's
contact, GST and bank/UPI details, or to see one vendor's jobs, bills and balance together.

## What the user approved
- A **Vendors** page in the sidebar under Finance & People, next to Outsourced.
- A row per vendor: name, type (Service provider / Supplier / Subscription), phone, payment terms,
  owed / paid / still due per currency (INR and AED never mixed).
- Vendors already in the data appear automatically; opening one with no saved record shows empty
  details to fill in.
- Details: contact person, phone, email, GSTIN, bank account or UPI, notes. Internal only: never on
  PDF, Word, WhatsApp or the client portal.
- Payment terms (advance %) are set on the vendor. The Outsourced page's terms panel becomes a link.
- Vendor page: jobs (documents with an outsourced line for the vendor), open bills with Mark paid,
  paid bills, totals.
- Outsourced-line provider box and vendor-bill vendor box suggest directory names; free text still
  allowed and a new name shows up in the directory.
- Renaming keeps the link to past bills and jobs. Delete only when the vendor has no bills or jobs.
- Not included: messaging vendors, vendor logins.

## Approaches
1. **Directory derived from data + optional saved record (chosen).** `db.vendors` holds only what the
   user saved; the list merges it with names found in lines, bills and subscriptions. No migration,
   nothing written until the user saves.
2. Seed `db.vendors` from all names once. Rejected: writes records the user never asked for and
   duplicates on later free-text names.
3. Replace free-text names with vendor ids everywhere. Rejected: touches every engine and old data.

## Data
`db.vendors = [{ id, name, keys: [key, ...], type, contact, phone, email, gstin, bank, upi, note }]`
- `key` = the existing provider key (lower-case, non-alphanumerics to `-`). `keys[0]` is the key the
  record was created with; a rename adds the new name's key, so bills and lines under either name
  still match.
- Terms stay in `db.providerTerms` (`{ key, advancePercent }`), stored under `keys[0]`, so the
  provider-bill engine keeps working unchanged.
- Bills match a vendor when `bill.providerKey` or the key of `bill.vendor` is in its keys.
  Referral-commission bills are partners, not vendors, and are left out.
- Type when no record: outsourced line or 'Outsourced services' bill → Service provider; subscription
  or 'Software & subscriptions' bill → Subscription; otherwise Supplier.

## Calls made by the builder
- Payment history is the list of paid bills (each paid bill already has its Accounts expense).
- Jobs list skips cancelled documents; it shows quotations, proformas and invoices.
- Suggestions use one shared `<datalist>`.
