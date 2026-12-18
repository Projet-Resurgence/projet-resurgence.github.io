// Archives RP : dépôt volontaire d'une action par son auteur.
// Brouillon, prévisualisation (rendue par le serveur), dépôt, mes contributions.
// Aucun texte n'est gardé dans le navigateur : le brouillon vit côté serveur.
import { ready, apiFetch, login } from '../components/auth.js?v=1.0.0';

const root = document.querySelector('.rpa-page');
const $ = (sel) => root.querySelector(sel);
const form = $('[data-form]');
const status = $('[data-status]');
const fmtDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' });
const STATUS = {
  draft: 'Brouillon', submitted: 'Déposée', withdrawn: 'Retirée', erased: 'Effacée', removed: 'Écartée par le staff',
};
const EVENTS = {
  created: 'Brouillon créé', revised: 'Texte modifié', submitted: 'Déposée dans l\'archive',
  consent_changed: 'Autorisations modifiées', withdrawn: 'Retirée', erased: 'Textes effacés',
  report_opened: 'Signalement reçu', report_resolved: 'Signalement traité', removed: 'Écartée par le staff',
};
const CONSENTS = ['archive', 'public_display', 'automated_processing'];
let currentId = null;
let currentStatus = 'draft';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function say(message, isError = false) {
  status.textContent = message || '';
  status.classList.toggle('is-error', Boolean(isError));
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
  const payload = {
    historical_country_name: fields.historical_country_name || '',
    historical_country_id: fields.historical_country_id ?? null,
    historical_date: fields.historical_date || '',
    discord_reference: fields.discord_reference || '',
    action_text: fields.action_text || '',
    authorship_declared: Boolean(fields.authorship_declared),
    consents: Object.fromEntries(CONSENTS.map((name) => [name, Boolean(fields[`consent_${name}`])])),
    bilan_state: bilanState,
  };
  // Le texte d'un bilan ne part que s'il est fourni ET qu'un titre est choisi.
  if (bilanState === 'provided') {
    payload.bilan_rights = fields.bilan_rights || null;
    payload.bilan_text = fields.bilan_text || '';
  }
  return payload;
}

function readForm() {
  const data = new FormData(form);
  const fields = Object.fromEntries(data.entries());
  for (const box of form.querySelectorAll('input[type=checkbox]')) fields[box.name] = box.checked;
  fields.historical_country_id = countryId(fields.historical_country_name || '');
  return collect(fields);
}

function fillForm(entry) {
  form.reset();
  form.elements.historical_country_name.value = entry.historical_country_name || '';
  form.elements.historical_date.value = entry.historical_date || '';
  form.elements.discord_reference.value = entry.discord_reference || '';
  form.elements.action_text.value = entry.action_text || '';
  form.elements.bilan_text.value = entry.bilan_text || '';
  form.elements.authorship_declared.checked = Boolean(entry.authorship_declared);
  for (const name of CONSENTS) form.elements[`consent_${name}`].checked = Boolean((entry.consents || {})[name]);
  for (const radio of form.querySelectorAll('input[name=bilan_state]')) radio.checked = radio.value === (entry.bilan_state || 'unknown');
  for (const radio of form.querySelectorAll('input[name=bilan_rights]')) radio.checked = radio.value === entry.bilan_rights;
  syncBilan();
}

function syncBilan() {
  const provided = form.querySelector('input[name=bilan_state]:checked')?.value === 'provided';
  $('[data-bilan]').hidden = !provided;
}

function setCurrent(entry) {
  currentId = entry ? entry.id : null;
  currentStatus = entry ? entry.status : 'draft';
  $('[data-form-title]').textContent = !entry ? 'Nouvelle contribution'
    : currentStatus === 'draft' ? 'Brouillon en cours' : 'Contribution déposée';
  $('[data-save]').textContent = currentStatus === 'submitted' ? 'Enregistrer les modifications' : 'Enregistrer le brouillon';
  $('[data-submit]').hidden = currentStatus !== 'draft';
  $('[data-new]').hidden = !entry;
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
  const payload = readForm();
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
  say(currentStatus === 'draft' ? 'Brouillon enregistré.' : 'Modifications enregistrées.');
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
  say('Action déposée dans l\'archive. Merci.');
  loadMine();
}

function startNew() {
  form.reset();
  syncBilan();
  setCurrent(null);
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
    box.append(el('p', 'rpa-help', `${revision.part === 'bilan' ? 'Bilan' : 'Action'}, version ${revision.revision} — ${fmtDate.format(new Date(revision.created_at))}`));
    box.append(el('pre', null, revision.body));
  }
}

function itemRow(entry) {
  const item = el('li', 'rpa-item');
  const head = el('div', 'rpa-item-head');
  const when = entry.historical_date ? ` · ${entry.historical_date}` : '';
  head.append(el('span', 'rpa-item-title', `${entry.historical_country_name || 'Pays non renseigné'}${when}`),
    el('span', 'rpa-badge', STATUS[entry.status] || entry.status));
  const actions = el('div', 'rpa-item-actions');
  const add = (label, handler) => {
    const button = el('button', 'sig-btn sig-btn-ghost sig-btn-small', label);
    button.type = 'button';
    button.addEventListener('click', handler);
    actions.append(button);
  };
  if (entry.status === 'draft' || entry.status === 'submitted') add(entry.status === 'draft' ? 'Reprendre' : 'Modifier', () => open(entry.id));
  if (entry.status !== 'draft') add('Historique', () => showHistory(entry));
  if (entry.status === 'draft') add('Supprimer', () => withdraw(entry, false));
  if (entry.status === 'submitted') add('Retirer', () => withdraw(entry, false));
  if (entry.status === 'submitted' || entry.status === 'withdrawn' || entry.status === 'removed') add('Effacer les textes', () => withdraw(entry, true));
  item.append(head, el('p', 'rpa-help', `Modifiée le ${fmtDate.format(new Date(entry.updated_at))}`), actions);
  return item;
}

async function loadMine() {
  const out = await apiFetch('/api/rp-archive/entries');
  const list = $('[data-list]');
  list.replaceChildren();
  const entries = (out && out.success && out.data.entries) || [];
  for (const entry of entries) list.append(itemRow(entry));
  $('[data-empty]').hidden = entries.length > 0;
  if (out && !out.success) say(out.error || 'Vos contributions ne peuvent pas être affichées pour le moment.', true);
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
  $('[data-editor]').hidden = false;
  $('[data-mine]').hidden = false;
  form.addEventListener('change', syncBilan);
  form.addEventListener('submit', (event) => event.preventDefault());
  $('[data-save]').addEventListener('click', save);
  $('[data-preview]').addEventListener('click', preview);
  $('[data-submit]').addEventListener('click', submit);
  $('[data-new]').addEventListener('click', startNew);
  loadMine();
}

if (root) load();
