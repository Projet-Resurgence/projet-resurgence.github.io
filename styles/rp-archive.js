// Archives RP : dépôt volontaire d'une action (avec son bilan) ou d'un traité par son auteur.
// Brouillon, prévisualisation (rendue par le serveur), dépôt, mes contributions.
// Aucun texte n'est gardé dans le navigateur : le brouillon vit côté serveur.
import { ready, apiFetch, login } from '../components/auth.js?v=1.0.0';

const root = document.querySelector('.rpa-page');
const $ = (sel) => root.querySelector(sel);
const form = $('[data-form]');
const status = $('[data-status]');
const fmtDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' });
const fmtDay = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' });
const STATUS = {
  draft: 'Brouillon', submitted: 'Déposée', withdrawn: 'Retirée', erased: 'Effacée', removed: 'Écartée par le staff',
};
const EVENTS = {
  created: 'Brouillon créé', revised: 'Texte modifié', submitted: 'Déposée dans l\'archive',
  consent_changed: 'Autorisations modifiées', withdrawn: 'Retirée', erased: 'Textes effacés',
  report_opened: 'Signalement reçu', report_resolved: 'Signalement traité', removed: 'Écartée par le staff',
  bilan_author_identified: 'Auteur du bilan indiqué', bilan_text_removed: 'Texte du bilan retiré à la demande de son auteur',
  author_added: 'Auteur ajouté', author_attached: 'Auteur rattaché à un compte', decision_recorded: 'Décision individuelle enregistrée',
  quarantined: 'Texte mis à l\'écart après le refus d\'un auteur', quarantine_released: 'Texte rétabli : le refus a été levé',
  quarantine_purged: 'Texte effacé à l\'échéance', part_erased: 'Texte effacé définitivement',
};
const KIND_LABELS = { action: 'Action', treaty: 'Traité' };
const PART_LABELS = { action: 'Action', bilan: 'Bilan', treaty: 'Traité' };
const SUBJECT_LABELS = { actions: 'mes actions', bilans: 'mes bilans', treaties: 'mes traités' };
let registryData = null;
const CONSENTS = ['archive', 'public_display', 'ai_classification', 'ai_training', 'model_publication'];
const PURPOSES = ['archive', 'ai_classification', 'ai_training', 'model_publication'];
const PURPOSE_LABELS = { archive: 'conservation', ai_classification: 'classement par IA', ai_training: 'entraînement', model_publication: 'publication de modèles' };
const SCOPE_LABELS = { both: 'tous', historical: 'rédigés avant la réponse', future: 'rédigés après la réponse' };
const BATCH_SEPARATOR = /^\s*={5,}\s*$/m;
let currentId = null;
let currentStatus = 'draft';
// Interrupteur des nouveaux dépôts, tel que PR_API le rend avec « Mes
// contributions ». C'est PR_API qui refuse (403 deposits_closed) : la page ne
// fait que ne pas proposer ce qui serait refusé. Inconnu = fermé.
let depositsOpen = false;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function say(message, isError = false) {
  status.textContent = message || '';
  status.classList.toggle('is-error', Boolean(isError));
  // Le message doit se voir là où l'on a cliqué (liste, lot, doublon) : sans
  // bouger la page s'il est déjà à l'écran.
  if (message && typeof status.scrollIntoView === 'function') status.scrollIntoView({ block: 'nearest' });
}

function countryId(name) {
  const wanted = name.trim().toLocaleLowerCase('fr');
  for (const option of root.querySelectorAll('#rpa-countries option')) {
    if (option.value.toLocaleLowerCase('fr') === wanted) return Number(option.dataset.id);
  }
  return null;
}

function collect(fields) {
  const bilanState = fields.bilan_state || 'unknown';
  const kind = fields.kind === 'treaty' ? 'treaty' : 'action';
  const names = String(fields.co_authors || '').split('\n').map((name) => name.trim()).filter(Boolean);
  const payload = {
    kind,
    written_on: (fields.written_on || '').trim(),
    co_authors: names,
    historical_country_name: fields.historical_country_name || '',
    historical_country_id: fields.historical_country_id ?? null,
    historical_date: fields.historical_date || '',
    discord_reference: fields.discord_reference || '',
    action_text: fields.action_text || '',
    authorship_declared: Boolean(fields.authorship_declared),
    consents: Object.fromEntries(CONSENTS.map((name) => [name, Boolean(fields[`consent_${name}`])])),
  };
  // Un traité n'a pas de bilan : rien de ce bloc ne part.
  if (kind === 'treaty') return payload;
  payload.bilan_state = bilanState;
  if (bilanState === 'provided' || bilanState === 'exists') payload.bilan_written_on = (fields.bilan_written_on || '').trim();
  // Le texte d'un bilan ne part que s'il est fourni ET qu'un titre est choisi.
  if (bilanState === 'provided') {
    payload.bilan_rights = fields.bilan_rights || null;
    payload.bilan_text = fields.bilan_text || '';
  }
  // L'auteur du bilan, distinct de l'auteur de l'action : un nom, jamais un compte.
  if ((bilanState === 'provided' || bilanState === 'exists') && fields.bilan_rights !== 'author') {
    payload.bilan_author_name = fields.bilan_author_name || '';
  }
  return payload;
}

function readForm() {
  const data = new FormData(form);
  const fields = Object.fromEntries(data.entries());
  for (const box of form.querySelectorAll('input[type=checkbox]')) fields[box.name] = box.checked;
  // Un champ désactivé n'entre pas dans FormData : le type, figé une fois la
  // contribution créée, se lit sur le bouton coché (un traité restait « action »).
  fields.kind = form.querySelector('input[name=kind]:checked')?.value || 'action';
  fields.historical_country_id = countryId(fields.historical_country_name || '');
  return collect(fields);
}

function fillForm(entry) {
  form.reset();
  form.elements.historical_country_name.value = entry.historical_country_name || '';
  form.elements.historical_date.value = entry.historical_date || '';
  form.elements.written_on.value = entry.written_on || '';
  form.elements.bilan_written_on.value = entry.bilan_written_on || '';
  // Seuls les auteurs encore non rattachés se corrigent ici ; les autres relèvent du staff.
  form.elements.co_authors.value = (entry.co_authors || []).filter((a) => !a.identified && a.part !== 'bilan').map((a) => a.name).join('\n');
  for (const radio of form.querySelectorAll('input[name=kind]')) radio.checked = radio.value === (entry.kind || 'action');
  form.elements.discord_reference.value = entry.discord_reference || '';
  form.elements.action_text.value = entry.action_text || '';
  form.elements.bilan_text.value = entry.bilan_text || '';
  form.elements.bilan_author_name.value = entry.bilan_rights === 'author' ? '' : (entry.bilan_author_name || '');
  form.elements.authorship_declared.checked = Boolean(entry.authorship_declared);
  for (const name of CONSENTS) form.elements[`consent_${name}`].checked = Boolean((entry.consents || {})[name]);
  for (const radio of form.querySelectorAll('input[name=bilan_state]')) radio.checked = radio.value === (entry.bilan_state || 'unknown');
  for (const radio of form.querySelectorAll('input[name=bilan_rights]')) radio.checked = radio.value === entry.bilan_rights;
  syncBilan();
}

function syncBilan() {
  const state = form.querySelector('input[name=bilan_state]:checked')?.value;
  const rights = form.querySelector('input[name=bilan_rights]:checked')?.value;
  const treaty = form.querySelector('input[name=kind]:checked')?.value === 'treaty';
  $('[data-bilan-fieldset]').hidden = treaty;
  $('[data-text-label]').textContent = treaty ? 'Texte original du traité' : 'Texte original de l\'action';
  $('[data-bilan]').hidden = state !== 'provided';
  $('[data-bilan-author]').hidden = !(state === 'exists' || (state === 'provided' && rights !== 'author'));
}

function setCurrent(entry) {
  currentId = entry ? entry.id : null;
  currentStatus = entry ? entry.status : 'draft';
  $('[data-form-title]').textContent = !entry ? 'Nouvelle contribution'
    : currentStatus === 'draft' ? 'Brouillon en cours' : 'Contribution déposée';
  $('[data-save]').textContent = currentStatus === 'submitted' ? 'Enregistrer les modifications' : 'Enregistrer le brouillon';
  $('[data-submit]').hidden = currentStatus !== 'draft';
  $('[data-new]').hidden = !entry;
  // Le type est fixé à la création : PR_API refuse de le changer.
  for (const radio of form.querySelectorAll('input[name=kind]')) radio.disabled = Boolean(entry);
  syncDeposits();
}

// Dépôts fermés : pas de nouvelle contribution ni de lot ; une contribution
// ouverte ne se modifie que pour retirer une autorisation.
function syncDeposits() {
  const closedOne = !depositsOpen && Boolean(currentId);
  $('[data-closed]').hidden = depositsOpen;
  $('[data-batch]').hidden = !depositsOpen;
  $('[data-editor]').hidden = !depositsOpen && !currentId;
  $('[data-consents-only]').hidden = !closedOne;
  for (const field of form.querySelectorAll('input, textarea')) {
    const consent = field.type === 'checkbox' && field.name.startsWith('consent_');
    field.disabled = closedOne && !(consent && field.checked)
      || (field.name === 'kind' && Boolean(currentId));
  }
  if (closedOne) {
    $('[data-form-title]').textContent = 'Retirer une autorisation';
    $('[data-save]').textContent = 'Retirer les autorisations décochées';
    $('[data-submit]').hidden = true;
    $('[data-preview]').hidden = true;
    $('[data-new]').textContent = 'Fermer';
  } else {
    $('[data-preview]').hidden = false;
    $('[data-new]').textContent = 'Nouvelle contribution';
  }
}

function showDuplicates(found) {
  const box = $('[data-duplicate]');
  box.replaceChildren();
  const own = (found && found.own) || [];
  const others = (found && found.others) || [];
  box.hidden = !own.length && !others.length;
  if (own.length) box.append(el('p', null, 'Vous avez déjà déposé ce texte : il n\'a pas besoin de l\'être une seconde fois.'));
  for (const ref of others) {
    box.append(el('p', null, 'Ce texte a déjà été déposé par un autre compte. Si vous en êtes l\'auteur, vous pouvez contester cette attribution ; le staff tranchera.'));
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', 'Contester l\'attribution');
    button.type = 'button';
    button.addEventListener('click', () => contest(ref, button));
    box.append(button);
  }
}

async function contest(ref, button) {
  const reason = window.prompt('Expliquez en quelques mots pourquoi ce texte est le vôtre (lu par le staff) :');
  if (!reason || !reason.trim()) return;
  button.disabled = true;
  const out = await apiFetch(`/api/rp-archive/reports/${encodeURIComponent(ref)}`, {
    method: 'POST', body: JSON.stringify({ kind: 'attribution', body: reason.trim() }),
  });
  say(out && out.success ? 'Contestation enregistrée. Le staff l\'examinera.' : (out && out.error) || 'Contestation impossible pour le moment.', !(out && out.success));
  if (!(out && out.success)) button.disabled = false;
}

async function save() {
  const full = readForm();
  // Dépôts fermés : on ne renvoie que les autorisations, qui ne peuvent que
  // se retirer (les cases encore cochées sont les seules modifiables).
  const payload = !depositsOpen && currentId ? { consents: full.consents } : full;
  const out = await apiFetch(currentId ? `/api/rp-archive/entries/${encodeURIComponent(currentId)}` : '/api/rp-archive/entries', {
    method: currentId ? 'PUT' : 'POST', body: JSON.stringify(payload),
  });
  if (!out || !out.success) {
    say((out && out.error) || 'Enregistrement impossible pour le moment.', true);
    if (out && out.duplicates) showDuplicates(out.duplicates);
    return null;
  }
  setCurrent(out.data);
  showDuplicates(out.data.duplicates);
  say(!depositsOpen ? 'Autorisations enregistrées.' : currentStatus === 'draft' ? 'Brouillon enregistré.' : 'Modifications enregistrées.');
  loadMine();
  return out.data;
}

async function preview() {
  const payload = readForm();
  const out = await apiFetch('/api/rp-archive/preview', {
    method: 'POST',
    body: JSON.stringify({ id: currentId, action_text: payload.action_text, bilan_text: payload.bilan_text || '' }),
  });
  if (!out || !out.success) { say((out && out.error) || 'Prévisualisation indisponible.', true); return; }
  // HTML produit par le moteur du site (texte échappé d'abord, balises fixes).
  $('[data-preview-action]').innerHTML = out.data.action_html;
  $('[data-preview-bilan]').innerHTML = out.data.bilan_html;
  $('[data-preview-bilan-wrap]').hidden = !out.data.bilan_html;
  $('[data-preview-panel]').hidden = false;
  showDuplicates(out.data.duplicates);
  say(out.data.duplicates_checked ? '' : 'Prévisualisation prête ; la recherche de doublons n\'a pas pu être faite.');
}

async function submit() {
  const saved = await save();
  if (!saved) return;
  const out = await apiFetch(`/api/rp-archive/entries/${encodeURIComponent(saved.id)}/submit`, { method: 'POST' });
  if (!out || !out.success) {
    say((out && out.error) || 'Dépôt impossible pour le moment.', true);
    if (out && out.duplicates) showDuplicates(out.duplicates);
    return;
  }
  setCurrent(out.data);
  say('Texte déposé dans l\'archive. Merci.');
  loadMine();
}

function startNew() {
  form.reset();
  syncBilan();
  setCurrent(null);
  $('[data-history]').hidden = true;
  showDuplicates(null);
  $('[data-preview-panel]').hidden = true;
  say('');
}

async function open(id) {
  const out = await apiFetch(`/api/rp-archive/entries/${encodeURIComponent(id)}`);
  if (!out || !out.success) { say((out && out.error) || 'Contribution introuvable.', true); return; }
  fillForm(out.data);
  setCurrent(out.data);
  showDuplicates(null);
  $('[data-editor]').scrollIntoView({ block: 'start' });
}

async function withdraw(entry, erase) {
  const question = entry.status === 'draft' ? 'Supprimer ce brouillon ?'
    : erase ? 'Effacer définitivement les textes de cette contribution ? Cette action ne se défait pas.'
      : 'Retirer cette contribution de l\'archive ? Toutes ses autorisations seront levées.';
  if (!window.confirm(question)) return;
  const out = await apiFetch(`/api/rp-archive/entries/${encodeURIComponent(entry.id)}/withdraw`, {
    method: 'POST', body: JSON.stringify({ erase: Boolean(erase) }),
  });
  say(out && out.success ? 'C\'est fait.' : (out && out.error) || 'Opération impossible pour le moment.', !(out && out.success));
  if (out && out.success && currentId === entry.id) startNew();
  loadMine();
}

async function showHistory(entry) {
  const box = $('[data-history]');
  const out = await apiFetch(`/api/rp-archive/entries/${encodeURIComponent(entry.id)}/history`);
  box.replaceChildren();
  box.hidden = false;
  if (!out || !out.success) { box.append(el('p', 'sig-muted', 'Historique indisponible.')); return; }
  box.append(el('h3', 'sig-h2', `Historique — ${entry.historical_country_name}`));
  const list = el('ol');
  for (const event of out.data.events) {
    list.append(el('li', null, `${fmtDate.format(new Date(event.created_at))} — ${EVENTS[event.action] || event.action}`));
  }
  box.append(list);
  for (const revision of out.data.revisions) {
    box.append(el('p', 'rpa-help', `${PART_LABELS[revision.part] || revision.part}, version ${revision.revision} — ${fmtDate.format(new Date(revision.created_at))}`));
    box.append(el('pre', null, revision.body));
  }
}

function itemRow(entry) {
  const item = el('li', 'rpa-item');
  const head = el('div', 'rpa-item-head');
  const when = entry.historical_date ? ` · ${entry.historical_date}` : '';
  head.append(el('span', 'rpa-item-title', `${KIND_LABELS[entry.kind] || 'Action'} — ${entry.historical_country_name || 'Pays non renseigné'}${when}`),
    el('span', 'rpa-badge', STATUS[entry.status] || entry.status));
  const actions = el('div', 'rpa-item-actions');
  const add = (label, handler) => {
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', label);
    button.type = 'button';
    button.addEventListener('click', handler);
    actions.append(button);
  };
  if (entry.status === 'draft' || entry.status === 'submitted') {
    add(!depositsOpen ? 'Autorisations' : entry.status === 'draft' ? 'Reprendre' : 'Modifier', () => open(entry.id));
  }
  if (entry.status !== 'draft') add('Historique', () => showHistory(entry));
  if (entry.status === 'draft') add('Supprimer', () => withdraw(entry, false));
  if (entry.status === 'submitted') add('Retirer', () => withdraw(entry, false));
  if (entry.status === 'submitted' || entry.status === 'withdrawn' || entry.status === 'removed') add('Effacer les textes', () => withdraw(entry, true));
  item.append(head);
  // Après un lot, pays et statut ne suffisent pas : le début du texte, et ses dates.
  if (entry.excerpt) item.append(el('p', 'rpa-excerpt', entry.excerpt));
  const dates = [];
  if (entry.written_on) dates.push(`rédigée en ${entry.written_on}`);
  dates.push(entry.submitted_at ? `déposée le ${fmtDay.format(new Date(entry.submitted_at))}` : `créée le ${fmtDay.format(new Date(entry.created_at))}`);
  dates.push(`modifiée le ${fmtDate.format(new Date(entry.updated_at))}`);
  item.append(el('p', 'rpa-help', dates.join(' · ').replace(/^./, (c) => c.toUpperCase())));
  if (entry.text_quarantined || entry.bilan_quarantined) {
    item.append(el('p', 'rpa-batch-flag', `${entry.text_quarantined ? 'Ce texte' : 'Le bilan'} est à l'écart : un de ses auteurs a refusé sa conservation. Il sera effacé à l'échéance, sauf si cet auteur revient sur son refus.`));
  }
  item.append(actions);
  return item;
}

async function loadMine() {
  const out = await apiFetch('/api/rp-archive/entries');
  const list = $('[data-list]');
  list.replaceChildren();
  const entries = (out && out.success && out.data.entries) || [];
  depositsOpen = Boolean(out && out.success && out.data.deposits_open);
  syncDeposits();
  for (const entry of entries) list.append(itemRow(entry));
  $('[data-empty]').hidden = entries.length > 0;
  if (out && !out.success) say(out.error || 'Vos contributions ne peuvent pas être affichées pour le moment.', true);
}

// ── Import par lots ─────────────────────────────────────────────────────────

let batchTexts = [];

function splitBatch(raw) {
  return raw.split(BATCH_SEPARATOR).map((part) => part.trim()).filter(Boolean);
}

function batchSay(message, isError = false) {
  const node = $('[data-batch-status]');
  node.textContent = message || '';
  node.classList.toggle('is-error', Boolean(isError));
}

async function batchPreview() {
  batchTexts = splitBatch($('[data-batch-form]').elements.batch_text.value);
  const list = $('[data-batch-list]');
  list.replaceChildren();
  $('[data-batch-submit]').hidden = true;
  $('[data-batch-drafts]').hidden = true;
  if (!batchTexts.length) { batchSay('Collez au moins une action.', true); return; }
  const out = await apiFetch('/api/rp-archive/batch/preview', {
    method: 'POST', body: JSON.stringify({ items: batchTexts.map((text) => ({ action_text: text })) }),
  });
  if (!out || !out.success) { batchSay((out && out.error) || 'Prévisualisation indisponible.', true); return; }
  out.data.items.forEach((item, index) => {
    const row = el('li', 'rpa-batch-item');
    row.dataset.index = String(index);
    const found = item.duplicates || {};
    const blocked = found.too_short || found.same_as !== null && found.same_as !== undefined
      || (found.own || []).length > 0 || (found.others || []).length > 0;
    const label = el('label', 'rpa-choice');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !blocked;
    box.dataset.include = '1';
    label.append(box, document.createTextNode(` Texte ${index + 1}`));
    const rendered = el('article', 'rpa-rendered');
    rendered.innerHTML = item.action_html; // rendu par le moteur du site
    row.append(label, rendered);
    if (found.too_short) row.append(el('p', 'rpa-batch-flag', 'Texte trop court pour être déposé.'));
    if (found.same_as !== null && found.same_as !== undefined) row.append(el('p', 'rpa-batch-flag', `Même texte que le n° ${found.same_as + 1} de ce lot.`));
    if ((found.own || []).length) row.append(el('p', 'rpa-batch-flag', 'Vous avez déjà déposé ce texte.'));
    if ((found.others || []).length) row.append(el('p', 'rpa-batch-flag', 'Déjà déposé par un autre compte : à contester depuis le formulaire, action par action.'));
    row.append(el('p', 'rpa-batch-result'));
    list.append(row);
  });
  $('[data-batch-submit]').hidden = false;
  $('[data-batch-drafts]').hidden = false;
  batchSay(out.data.duplicates_checked ? `${batchTexts.length} action(s) lue(s). Décochez celles à laisser de côté.`
    : 'La recherche de doublons n\'a pas pu être faite ; ils seront vérifiés au dépôt.');
}

async function batchSend(submit) {
  const common = readForm();
  const rows = [...root.querySelectorAll('.rpa-batch-item')].filter((row) => row.querySelector('[data-include]').checked);
  if (!rows.length) { batchSay('Aucune action cochée.', true); return; }
  const items = rows.map((row) => ({
    kind: common.kind,
    written_on: common.written_on,
    historical_country_name: common.historical_country_name,
    historical_country_id: common.historical_country_id,
    historical_date: common.historical_date,
    authorship_declared: common.authorship_declared,
    consents: common.consents,
    action_text: batchTexts[Number(row.dataset.index)],
  }));
  const out = await apiFetch('/api/rp-archive/batch', { method: 'POST', body: JSON.stringify({ items, submit }) });
  if (!out || !out.success) { batchSay((out && out.error) || 'Import impossible pour le moment.', true); return; }
  out.data.results.forEach((result, position) => {
    const row = rows[position];
    const note = row.querySelector('.rpa-batch-result');
    note.textContent = result.ok ? (result.status === 'submitted' ? 'Déposée.' : 'Enregistrée en brouillon.')
      : `Refusée : ${result.error || 'raison inconnue'}${result.id ? ' (gardée en brouillon)' : ''}`;
    row.querySelector('[data-include]').checked = false;
    row.querySelector('[data-include]').disabled = true;
  });
  batchSay(`${out.data.accepted} acceptée(s), ${out.data.refused} refusée(s).`, out.data.refused > 0);
  loadMine();
}

// ── Registre : ce que j'autorise pour mes actions, mes bilans, mes traités ──

function describeAnswer(answer) {
  const granted = PURPOSES.filter((name) => answer.purposes[name]).map((name) => PURPOSE_LABELS[name]);
  return `${fmtDate.format(new Date(answer.answered_at))} — ${SUBJECT_LABELS[answer.subject] || answer.subject}, ${SCOPE_LABELS[answer.scope]} : ${granted.length ? granted.join(', ') : 'tout refusé'}`;
}

function syncRegistrySubject() {
  if (!registryData) return;
  const fields = $('[data-registry-form]').elements;
  const mine = registryData.current[fields.subject.value] || {};
  const current = mine.future || mine.historical;
  // Sans réponse pour ce type de texte : aucune case cochée, jamais celles d'un autre type.
  for (const name of PURPOSES) fields[name].checked = Boolean(current && current.purposes[name]);
}

async function decideOne(request, purposes, button) {
  const refuses = purposes.archive === false;
  if (refuses && !window.confirm('Refuser la conservation de ce texte le retire aussitôt de la consultation et de tout traitement, puis l\'efface à l\'échéance. Continuer ?')) return;
  button.disabled = true;
  const out = await apiFetch('/api/rp-archive/decisions', { method: 'POST', body: JSON.stringify({ ref: request.ref, purposes }) });
  const node = $('[data-registry-status]');
  node.classList.toggle('is-error', !(out && out.success));
  node.textContent = out && out.success ? 'Décision enregistrée pour ce texte.' : (out && out.error) || 'Enregistrement impossible pour le moment.';
  if (out && out.success) loadRegistry(); else button.disabled = false;
}

async function confirmDate(request, input, button) {
  const node = $('[data-registry-status]');
  const value = input.value.trim();
  if (!/^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$/.test(value)) {
    node.classList.add('is-error');
    node.textContent = 'Indiquez la date de rédaction sous la forme AAAA, AAAA-MM ou AAAA-MM-JJ.';
    return;
  }
  button.disabled = true;
  const out = await apiFetch('/api/rp-archive/dates', { method: 'POST', body: JSON.stringify({ ref: request.ref, part: request.part, written_on: value }) });
  node.classList.toggle('is-error', !(out && out.success));
  node.textContent = out && out.success ? 'Date de rédaction confirmée.' : (out && out.error) || 'Enregistrement impossible pour le moment.';
  if (out && out.success) loadRegistry(); else button.disabled = false;
}

// La date que le déposant a indiquée ne vaut pas pour votre accord : seule
// celle que vous confirmez, ou que le staff atteste, compte (I2).
function dateLine(request) {
  if (request.date_basis === 'author') return `date de rédaction confirmée par vous : ${request.written_on_for_you}`;
  if (request.date_basis === 'staff') return `date de rédaction attestée par le staff : ${request.written_on_for_you}`;
  return request.written_on ? `date indiquée par le déposant : ${request.written_on}, à confirmer` : 'date de rédaction inconnue';
}

function requestRow(request) {
  const row = el('li', 'rpa-request');
  const when = dateLine(request);
  const game = request.historical_date ? ` · ${request.historical_date}` : '';
  row.append(el('span', 'rpa-item-title', `${PART_LABELS[request.part] || request.part} — ${request.historical_country_name || 'Pays non renseigné'}${game}`),
    el('p', 'rpa-help', `${when}${request.text_provided ? '' : ' · texte non fourni'}`));
  const actions = el('div', 'rpa-item-actions');
  const add = (label, purposes) => {
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', label);
    button.type = 'button';
    button.addEventListener('click', () => decideOne(request, purposes, button));
    actions.append(button);
  };
  add('Autoriser sa conservation seulement', { archive: true, ai_classification: false, ai_training: false, model_publication: false });
  add('Tout refuser pour ce texte', { archive: false, ai_classification: false, ai_training: false, model_publication: false });
  row.append(actions);
  if (!request.date_basis) {
    const dating = el('div', 'rpa-item-actions');
    const input = el('input', 'rpa-input rpa-input-short');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.placeholder = 'AAAA-MM';
    input.setAttribute('aria-label', 'Date à laquelle vous avez rédigé ce texte');
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', 'Confirmer la date de rédaction');
    button.type = 'button';
    button.addEventListener('click', () => confirmDate(request, input, button));
    dating.append(input, button);
    row.append(dating);
  }
  return row;
}

function refusedRow(text) {
  const row = el('li', 'rpa-request');
  const game = text.historical_date ? ` · ${text.historical_date}` : '';
  row.append(el('span', 'rpa-item-title', `${PART_LABELS[text.part] || text.part} — ${text.historical_country_name || 'Pays non renseigné'}${game}`));
  if (text.reauthorised_at) {
    row.append(el('p', 'rpa-help', `réautorisé le ${fmtDate.format(new Date(text.reauthorised_at))}`));
    return row;
  }
  row.append(el('p', 'rpa-help', `effacé le ${fmtDate.format(new Date(text.erased_at))}`));
  const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', 'Réautoriser son dépôt');
  button.type = 'button';
  button.addEventListener('click', async () => {
    if (!window.confirm('Réautoriser ce texte permet à quelqu\'un de le déposer de nouveau. Aucun usage n\'est autorisé pour autant. Continuer ?')) return;
    button.disabled = true;
    const out = await apiFetch(`/api/rp-archive/refused-texts/${encodeURIComponent(text.id)}/reauthorise`, { method: 'POST' });
    const node = $('[data-registry-status]');
    node.classList.toggle('is-error', !(out && out.success));
    node.textContent = out && out.success ? 'Texte réautorisé.' : (out && out.error) || 'Enregistrement impossible pour le moment.';
    if (out && out.success) renderRefused(out.data); else button.disabled = false;
  });
  row.append(button);
  return row;
}

// I6 — un texte à l'écart à la suite de SON refus : l'auteur doit pouvoir y
// revenir avant l'échéance. Sous un refus général, c'est une exception
// explicite pour ce seul texte (D5), qu'un nouveau refus général révoquera.
function setAsideRow(text) {
  const row = el('li', 'rpa-request');
  const game = text.historical_date ? ` · ${text.historical_date}` : '';
  row.append(el('span', 'rpa-item-title', `${PART_LABELS[text.part] || text.part} — ${text.historical_country_name || 'Pays non renseigné'}${game}`),
    el('p', 'rpa-help', `effacé au plus tard le ${fmtDate.format(new Date(text.expires_at))}`));
  if (text.restorable) {
    const actions = el('div', 'rpa-item-actions');
    const exception = text.general_refusal && !text.individual_refusal;
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', exception ? 'Faire une exception pour ce texte' : 'Rétablir sa conservation');
    button.type = 'button';
    button.addEventListener('click', () => {
      const question = exception
        ? 'Votre refus général reste en vigueur pour vos autres textes. Autoriser la conservation de ce seul texte ? Ses autres usages restent refusés, et un nouveau refus général révoquera cette exception.'
        : 'Rétablir la conservation de ce texte ? Ses autres usages restent refusés.';
      if (!window.confirm(question)) return;
      decideOne(text, { archive: true }, button);
    });
    actions.append(button);
    row.append(actions);
    if (exception) row.append(el('p', 'rpa-help', 'Écarté par votre réponse générale.'));
  }
  return row;
}

function renderRefused(data) {
  const texts = (data && data.texts) || [];
  $('[data-refused]').hidden = !texts.length;
  $('[data-refused-list]').replaceChildren(...texts.map(refusedRow));
}

function renderRegistry(data) {
  registryData = data;
  const pending = $('[data-registry-pending]');
  pending.hidden = !data.pending;
  pending.textContent = data.pending
    ? `${data.pending} texte(s) dont vous êtes indiqué comme auteur attendent votre réponse. Sans réponse, rien n'est autorisé. Répondez pour tous ci-dessous, ou texte par texte.` : '';
  const requests = $('[data-registry-requests]');
  requests.replaceChildren();
  for (const request of data.requests || []) requests.append(requestRow(request));
  $('[data-registry-quarantine]').hidden = !data.quarantined;
  $('[data-registry-quarantine-text]').textContent = data.quarantined
    ? `${data.quarantined} texte(s) sont à l'écart à la suite de votre refus : invisibles et hors de tout traitement, ils seront effacés au plus tard ${data.quarantine_days} jours après le refus. Vous pouvez revenir sur ce refus d'ici là.` : '';
  $('[data-registry-quarantine-list]').replaceChildren(...(data.quarantined_texts || []).map(setAsideRow));
  for (const node of root.querySelectorAll('[data-quarantine-days]')) node.textContent = String(data.quarantine_days);
  const history = $('[data-registry-history]');
  history.replaceChildren();
  for (const answer of [...data.history].reverse()) history.append(el('li', null, describeAnswer(answer)));
  syncRegistrySubject();
}

async function eraseRefused() {
  if (!window.confirm('Effacer définitivement, maintenant, les textes mis à l\'écart à la suite de votre refus ? Cette action ne se défait pas.')) return;
  const out = await apiFetch('/api/rp-archive/quarantine/erase', { method: 'POST' });
  const node = $('[data-registry-status]');
  node.classList.toggle('is-error', !(out && out.success));
  node.textContent = out && out.success ? `${out.data.erased} texte(s) effacé(s).` : (out && out.error) || 'Effacement impossible pour le moment.';
  if (out && out.success) loadRegistry();
}

async function loadRegistry() {
  const out = await apiFetch('/api/rp-archive/consent');
  if (out && out.success) renderRegistry(out.data);
  const refused = await apiFetch('/api/rp-archive/refused-texts');
  if (refused && refused.success) renderRefused(refused.data);
}

async function saveRegistry() {
  const fields = $('[data-registry-form]').elements;
  const node = $('[data-registry-status]');
  // Rien n'est choisi d'avance : ni le type de textes, ni la portée.
  if (!fields.subject.value || !fields.scope.value) {
    node.classList.add('is-error');
    node.textContent = 'Choisissez les textes que cette réponse concerne, et pour quelle période.';
    return;
  }
  const refusesArchive = !fields.archive.checked;
  if (refusesArchive && !window.confirm('Refuser la conservation retire aussitôt de la consultation et de tout traitement vos textes que cette réponse couvre, puis les efface à l\'échéance. Continuer ?')) return;
  const out = await apiFetch('/api/rp-archive/consent', {
    method: 'POST',
    body: JSON.stringify({
      subject: fields.subject.value,
      scope: fields.scope.value,
      purposes: Object.fromEntries(PURPOSES.map((name) => [name, fields[name].checked])),
    }),
  });
  node.classList.toggle('is-error', !(out && out.success));
  node.textContent = out && out.success ? 'Réponse enregistrée.' : (out && out.error) || 'Enregistrement impossible pour le moment.';
  if (out && out.success) renderRegistry(out.data);
}

async function load() {
  const user = await ready();
  if (!user) {
    const button = $('[data-login]');
    button.hidden = false;
    button.addEventListener('click', login);
    return;
  }
  $('[data-staff-right]').hidden = !(user.is_staff || user.is_admin);
  // L'éditeur et le lot n'apparaissent qu'une fois l'interrupteur connu (loadMine).
  $('[data-mine]').hidden = false;
  form.addEventListener('change', syncBilan);
  form.addEventListener('submit', (event) => event.preventDefault());
  $('[data-save]').addEventListener('click', save);
  $('[data-preview]').addEventListener('click', preview);
  $('[data-submit]').addEventListener('click', submit);
  $('[data-new]').addEventListener('click', startNew);
  $('[data-registry]').hidden = false;
  $('[data-batch-form]').addEventListener('submit', (event) => event.preventDefault());
  const batchFileInput = $('[data-batch-files]');
  if (batchFileInput) {
    batchFileInput.addEventListener('change', async (event) => {
      const files = [...(event.target.files || [])];
      if (!files.length) return;
      const statusEl = $('[data-batch-status]');
      const ta = $('[data-batch-form]').elements.batch_text;
      const maxChars = Number(root.dataset.maxBody || 120000);
      const chunks = [];
      for (const file of files) {
        if (file.size > maxChars * 4) {
          if (statusEl) statusEl.textContent = `Fichier ignoré (trop volumineux) : ${file.name}`;
          continue;
        }
        const raw = await file.text();
        if (file.name.toLowerCase().endsWith('.json')) {
          try {
            const parsed = JSON.parse(raw);
            const msgs = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.messages) ? parsed.messages : [parsed]);
            for (const m of msgs) {
              const data = m?.data || m || {};
              const parts = [];
              if (data.content) parts.push(String(data.content));
              if (Array.isArray(data.embeds)) {
                for (const emb of data.embeds) {
                  if (emb.title) parts.push(`## ${emb.title}`);
                  if (emb.description) parts.push(String(emb.description));
                  if (Array.isArray(emb.fields)) {
                    for (const f of emb.fields) parts.push(`**${f.name || ''}**\n${f.value || ''}`);
                  }
                }
              }
              const joined = parts.join('\n\n').trim();
              if (joined) chunks.push(joined);
            }
          } catch (_) {
            if (raw.trim()) chunks.push(raw.trim());
          }
        } else if (raw.trim()) {
          chunks.push(raw.trim());
        }
      }
      if (chunks.length) {
        const existing = ta.value.trim();
        ta.value = [existing, ...chunks].filter(Boolean).join('\n=====\n');
        if (statusEl) statusEl.textContent = `${chunks.length} texte(s) chargé(s) localement. Cliquez sur « Prévisualiser le lot » pour vérifier avant dépôt.`;
      }
      event.target.value = '';
    });
  }
  $('[data-registry-form]').addEventListener('submit', (event) => event.preventDefault());
  $('[data-batch-preview]').addEventListener('click', batchPreview);
  $('[data-batch-submit]').addEventListener('click', () => batchSend(true));
  $('[data-batch-drafts]').addEventListener('click', () => batchSend(false));
  $('[data-registry-save]').addEventListener('click', saveRegistry);
  $('[data-quarantine-erase]').addEventListener('click', eraseRefused);
  for (const radio of root.querySelectorAll('[data-registry-form] input[name=subject]')) radio.addEventListener('change', syncRegistrySubject);
  loadMine();
  loadRegistry();
}

if (root) load();
