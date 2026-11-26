'use strict';

/*
 * Compact sales pipeline: one-line cards, details open in a side panel.
 * cardData is pure; the wrapper below replaces window.pipeline once.
 */
(function (root) {
  const TONES = { sent: 'sent', paid: 'good', accepted: 'good', won: 'good', draft: 'muted', cancelled: 'bad', declined: 'bad', rejected: 'bad', lead: 'lead' };

  function cardData(entry) {
    const isDoc = entry.kind === 'document';
    const statusText = isDoc ? String(status(entry.document) || '') : 'Lead';
    return {
      id: entry.id,
      kind: isDoc ? 'document' : 'client',
      title: entry.client.name,
      amountText: isDoc ? (entry.value ? fmt(entry.document, entry.value) : 'not set') : '',
      statusText,
      statusTone: TONES[statusText.toLowerCase()] || 'neutral'
    };
  }

  const api = { cardData };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.crmPipelineCompact = api;

  if (typeof root.pipeline !== 'function' || root.pipeline.compactWrapped) return;

  let openId = '';
  const openProfile = id => `selectedClient='${id}';pipelineDrawerClientId='';pipelineCardClose(true);view='Clients';render()`;
  const row = (label, value) => `<div class="pcp-row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;

  function card(item) {
    const data = cardData(item);
    const doc = item.document;
    const draggable = item.kind === 'document'
      ? (doc.type === 'Quotation' ? `draggable="true" ondragstart="pipelineDocumentDrag(event,'${doc.id}')"` : '')
      : `draggable="true" ondragstart="event.dataTransfer.setData('text/plain','${item.client.id}');event.dataTransfer.effectAllowed='move'"`;
    const open = `pipelineCardOpen('${esc(data.id)}')`;
    return `<article class="lead-card compact-card ${item.kind === 'document' ? 'quotation-opportunity' : ''}" ${draggable} tabindex="0" role="button" aria-label="Open details for ${esc(data.title)}" onclick="${open}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();${open}}"><strong class="compact-name">${esc(data.title)}</strong>${data.amountText ? `<span class="compact-amount">${esc(data.amountText)}</span>` : ''}<span class="compact-status tone-${data.statusTone}"><i aria-hidden="true"></i>${esc(data.statusText)}</span>${item.kind === 'client' ? leadScoreMarkup(item.client) : ''}</article>`;
  }

  function panel(entries) {
    const item = entries.find(entry => entry.id === openId);
    if (!item) return '';
    const data = cardData(item);
    const client = item.client;
    let rows;
    if (item.kind === 'document') {
      const doc = item.document;
      rows = row('Project', doc.project || docLabel(doc.type)) + row('Document', `${docLabel(doc.type)} ${doc.number || ''}`.trim()) + row('Status', data.statusText) + row('Amount', data.amountText);
    } else {
      const due = (db.tasks || []).filter(task => task.clientId === client.id && !task.done && task.due).map(task => task.due).sort()[0];
      rows = row('Stage', item.stage) + row('Contact', [client.contact, client.phone, client.email].filter(Boolean).join(' · ') || 'Not added') + row('Source', client.source || 'Direct') + row('Next follow-up', due || 'None scheduled');
    }
    return `<aside id="pipelineCardPanel" class="pipeline-card-panel" role="dialog" aria-modal="false" aria-label="${esc(data.title)} details"><header><h3>${esc(data.title)}</h3><button type="button" class="pcp-close" aria-label="Close details" onclick="pipelineCardClose()">&times;</button></header><dl>${rows}</dl><button type="button" class="primary pipeline-open-profile" onclick="${openProfile(client.id)}">Open client profile →</button></aside>`;
  }

  root.pipelineCardOpen = id => {
    openId = String(id);
    render();
    const close = root.document && root.document.querySelector && root.document.querySelector('#pipelineCardPanel .pcp-close');
    if (close) close.focus();
  };
  root.pipelineCardClose = skipRender => { openId = ''; if (skipRender !== true) render(); };
  if (root.document && root.document.addEventListener) {
    root.document.addEventListener('keydown', event => { if (event.key === 'Escape' && openId && typeof view !== 'undefined' && view === 'Pipeline') root.pipelineCardClose(); });
  }

  root.pipeline = function () {
    const entries = pipelineEntries();
    const lanes = STAGES.map(stage => {
      const items = entries.filter(item => item.stage === stage);
      return `<section class="lane pipeline-dropzone" ondragover="event.preventDefault();this.classList.add('drag-over')" ondragleave="this.classList.remove('drag-over')" ondrop="this.classList.remove('drag-over');pipelineDrop('${stage}',event)"><header><h3>${esc(stage)}<span class="counts">${items.length}</span></h3></header><div class="pipeline-cards">${items.length ? items.map(card).join('') : '<div class="pipeline-empty">Drop a lead here</div>'}</div></section>`;
    }).join('');
    return pageHeader('Sales pipeline.', `<button onclick="nav('Automations')">Automation centre</button><button class="primary" onclick="editClient()">+ Add lead</button>`, 'Select a card for details. Drag a quotation or lead to change its stage.') + `<div class="pipeline advanced-pipeline compact-pipeline">${lanes}</div>${panel(entries)}`;
  };
  root.pipeline.compactWrapped = true;
})(typeof window !== 'undefined' ? window : globalThis);
