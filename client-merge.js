'use strict';
// Merge duplicate clients (2026-11-28).
// Moves everything linked to one client record onto another, fills the kept
// client's empty details from the duplicate, then removes the duplicate.
// Issued documents keep the client details printed on them (name, address,
// GSTIN) because those are the record of what was sent; only the link moves.
(function (root) {
  // Every place a workspace record points at a client id.
  const LINKS = [
    ['documents', d => d.client && d.client.id, (d, id) => { d.client = { ...(d.client || {}), id }; }],
    ['documents', d => d.clientId, (d, id) => { d.clientId = id; }],
    ['tasks', t => t.clientId, (t, id) => { t.clientId = id; }],
    ['projects', p => p.clientId, (p, id) => { p.clientId = id; }],
    ['contracts', c => c.clientId, (c, id) => { c.clientId = id; }],
    ['emailLog', e => e.clientId, (e, id) => { e.clientId = id; }]
  ];
  const FILL_FIELDS = ['contact', 'email', 'phone', 'address', 'gstin', 'source', 'value'];

  const key = name => String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/s$/, '');

  // Clients whose names match once case, spaces, punctuation and a trailing "s" are ignored.
  function likelyDuplicates(clients, clientId) {
    const me = (clients || []).find(c => c.id === clientId);
    if (!me) return [];
    const k = key(me.name);
    return (clients || []).filter(c => c.id !== clientId && k && key(c.name) === k);
  }

  function linkCounts(state, clientId) {
    const counts = {};
    LINKS.forEach(([collection, get]) => {
      const n = ((state && state[collection]) || []).filter(item => item && get(item) === clientId).length;
      if (n) counts[collection] = Math.max(counts[collection] || 0, n);
    });
    // Documents matched only by name (no id) also move with a merge via their client id fallback.
    return counts;
  }

  // Mutates state. Returns { moved: { collection: n }, filled: [field], kept, removed } or throws.
  function mergeClients(state, keepId, removeId) {
    if (!state || !Array.isArray(state.clients)) throw new Error('No clients to merge.');
    if (!keepId || !removeId || keepId === removeId) throw new Error('Choose two different clients.');
    const keep = state.clients.find(c => c.id === keepId);
    const drop = state.clients.find(c => c.id === removeId);
    if (!keep || !drop) throw new Error('Client not found.');
    // A document links by both client.id and clientId: count each record once.
    const touched = {};
    LINKS.forEach(([collection, get, set]) => {
      ((state[collection]) || []).forEach(item => {
        if (item && get(item) === removeId) { set(item, keepId); (touched[collection] = touched[collection] || new Set()).add(item); }
      });
    });
    // Older documents may name the client without an id: link those to the kept client too.
    const dropName = String(drop.name || '').trim().toLowerCase();
    (state.documents || []).forEach(d => {
      const named = d && String((d.client && d.client.name) || '').trim().toLowerCase();
      if (d && !(d.client && d.client.id) && !d.clientId && dropName && named === dropName) {
        d.client = { ...(d.client || {}), id: keepId }; d.clientId = keepId;
        (touched.documents = touched.documents || new Set()).add(d);
      }
    });
    const moved = {};
    Object.keys(touched).forEach(c => { moved[c] = touched[c].size; });
    const filled = [];
    FILL_FIELDS.forEach(f => {
      const empty = keep[f] == null || keep[f] === '' || (f === 'value' && !Number(keep[f]));
      if (empty && drop[f] != null && drop[f] !== '' && !(f === 'value' && !Number(drop[f]))) { keep[f] = drop[f]; filled.push(f); }
    });
    if (drop.notes && String(drop.notes).trim() && !String(keep.notes || '').includes(String(drop.notes).trim())) {
      keep.notes = [keep.notes, `Merged from ${drop.name}: ${drop.notes}`].filter(Boolean).join('\n');
      filled.push('notes');
    }
    if (drop.created && (!keep.created || String(drop.created) < String(keep.created))) keep.created = drop.created;
    state.clients = state.clients.filter(c => c.id !== removeId);
    return { moved, filled, kept: keep.name, removed: drop.name };
  }

  const api = { mergeClients, likelyDuplicates, linkCounts, LINKS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.crmClientMerge = api;
  if (!root.document || root.__clientMergeInstalled) return;
  root.__clientMergeInstalled = true;

  // ----- client profile: "Duplicate client?" panel -----
  // CRM globals (db, view, selectedClient, draft) are top-level let/const, so use them bare.
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const describe = counts => Object.entries(counts).map(([k, n]) => `${n} ${k === 'emailLog' ? 'emails' : k}`).join(', ') || 'no linked records';

  function panelHtml(clientId) {
    const clients = db.clients || [];
    const likely = likelyDuplicates(clients, clientId);
    const others = clients.filter(c => c.id !== clientId && !likely.includes(c)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const option = (c, hint) => `<option value="${esc(c.id)}">${esc(c.name)}${hint ? ' (looks like the same client)' : ''}</option>`;
    const hint = likely.length ? `<p class="sub"><b>Possible duplicate:</b> ${likely.map(c => esc(c.name)).join(', ')}.</p>` : '';
    return `<div class="panel-head"><h3>Duplicate client?</h3></div>${hint}
      <div class="ledger-controls">
        <label>Merge this client<select id="clientMergeSource" aria-label="Client to merge into this one">${likely.map(c => option(c, true)).join('')}${others.map(c => option(c, false)).join('')}</select></label>
        <button type="button" onclick="crmClientMerge.mergeInto('${esc(clientId)}')">Merge into this client</button>
      </div>
      <p class="sub">Its documents, tasks, projects and emails move here, empty details are filled in, and the duplicate is removed. Issued documents keep the name and address printed on them.</p>`;
  }

  function mergeInto(keepId) {
    const select = document.getElementById('clientMergeSource');
    const removeId = select && select.value;
    const keep = (db.clients || []).find(c => c.id === keepId);
    const drop = (db.clients || []).find(c => c.id === removeId);
    if (!keep || !drop) { toast('Choose the duplicate client first.'); return; }
    const counts = linkCounts(db, removeId);
    if (!confirm(`Merge "${drop.name}" into "${keep.name}"? ${describe(counts)} will move to "${keep.name}" and "${drop.name}" will be removed. This cannot be undone.`)) return;
    let result;
    const ok = commitChange(() => { result = mergeClients(db, keepId, removeId); }, `Merged client ${drop.name} into ${keep.name}`);
    if (ok && result) toast(`Merged "${result.removed}" into "${result.kept}" (${describe(result.moved)} moved).`);
  }
  root.crmClientMerge.mergeInto = mergeInto;

  function afterRender() {
    try {
      if (typeof view === 'undefined' || view !== 'Clients' || typeof selectedClient === 'undefined' || !selectedClient || (typeof draft !== 'undefined' && draft)) return;
      if ((db.clients || []).length < 2) return;
      const app = document.getElementById('app');
      if (!app) return;
      let section = document.getElementById('clientMergePanel');
      if (!section) { section = document.createElement('section'); section.className = 'panel client-merge-panel'; section.id = 'clientMergePanel'; }
      section.innerHTML = panelHtml(selectedClient);
      app.appendChild(section);
    } catch (error) { console.error('Client merge panel error', error); }
  }
  const previous = root.render;
  if (typeof previous === 'function') {
    root.render = function () { const out = previous.apply(this, arguments); afterRender(); return out; };
  }
})(typeof window !== 'undefined' ? window : globalThis);
