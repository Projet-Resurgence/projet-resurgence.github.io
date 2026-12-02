// « Vous avez gagné » — la notification d'un gagnant de giveaway, par-dessus le
// site public et le tableau de bord (Game-Dashboard#61).
//
// Le gagnant est aussi contacté par l'administration ; cette fenêtre lui dit, là
// où il passe son temps, qu'il a gagné, ce qu'il a gagné, et jusqu'à quand il
// peut répondre. Elle ne montre jamais de code : le gain est remis à la main.
// Elle s'affiche une fois par étape (gagné, puis contacté), jamais par-dessus
// une autre fenêtre, et rien ne s'affiche si l'API ne répond pas.
//
// CE FICHIER EST COPIÉ OCTET POUR OCTET dans Game-Dashboard/static/js/advent/
// (tests/regression/test_advent_prompt_is_shared.py). Ce qui diffère d'un site
// à l'autre arrive par `startGiveawayNotice(options)`.
import { el } from './advent-common.js?v=1.2.0';

const SEEN_KEY = 'pr-giveaway-notice-seen';
const fmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

function seen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (e) { return new Set(); }
}

function remember(mark) {
  try {
    const all = seen();
    all.add(mark);
    localStorage.setItem(SEEN_KEY, JSON.stringify([...all]));
  } catch (e) { /* stockage refusé : la fenêtre reviendra, rien de grave */ }
}

function loadStyle(href) {
  if (document.querySelector(`link[href="${href}"]`)) return Promise.resolve();
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = link.onerror = () => resolve();
    document.head.append(link);
  });
}

/**
 * options.ready(), options.getUser(), options.apiFetch(url) : comme l'invitation de l'Avent ;
 * options.mineUrl      relais « mes giveaways » de ce site ;
 * options.styleHref    la feuille advent-prompt.css de ce site ;
 * options.giveawayUrl(key)  l'adresse de la page du giveaway.
 */
export async function startGiveawayNotice(options) {
  await options.ready();
  if (!options.getUser()) return;
  const res = await options.apiFetch(options.mineUrl);
  const mine = (res && res.success && res.data && res.data.giveaways) || [];
  const already = seen();
  const win = mine.find((g) => g.won && ['pending', 'contacted'].includes(g.delivery)
    && !already.has(`${g.key}:${g.delivery}`));
  if (!win || document.querySelector('dialog[open]')) return;
  await loadStyle(options.styleHref);

  const dialog = el('dialog', 'adv-pop gw-notice');
  dialog.setAttribute('aria-labelledby', 'gw-notice-title');
  const close = () => {
    remember(`${win.key}:${win.delivery}`);
    if (dialog.open) dialog.close();
  };
  const closeButton = el('button', 'adv-pop-close', '×');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Fermer');
  closeButton.addEventListener('click', close);
  const title = el('h2', 'adv-pop-title', 'Vous avez gagné !');
  title.id = 'gw-notice-title';
  const lead = el('p', 'adv-pop-lead');
  lead.append(el('strong', null, win.title), ' — le tirage au sort vous a désigné.');
  const prizes = el('div', 'adv-pop-rewards');
  (win.prizes || []).forEach((label) => prizes.append(el('span', 'sig-reward is-giveaway', label)));
  const how = el('p', 'adv-pop-msg',
    win.delivery === 'contacted'
      ? `L'équipe du Projet Résurgence vous a écrit en message privé sur Discord.${win.respond_by ? ` Répondez avant le ${fmt.format(new Date(win.respond_by))}.` : ''}`
      : `L'équipe du Projet Résurgence va vous écrire en message privé sur Discord, sur votre compte lié. Vous aurez ${win.response_days || 14} jours pour répondre.`);
  const safety = el('p', 'adv-pop-lead',
    'Votre gain vous sera remis par un membre de l\'équipe, qui ne vous demandera jamais de mot de passe ni de paiement — jamais par un lien reçu d\'un inconnu.');
  const actions = el('div', 'adv-pop-actions');
  const link = el('a', 'adv-pop-btn is-primary', 'Voir le giveaway');
  link.href = options.giveawayUrl(win.key);
  link.addEventListener('click', () => remember(`${win.key}:${win.delivery}`));
  const ok = el('button', 'adv-pop-btn is-ghost', 'Compris');
  ok.type = 'button';
  ok.addEventListener('click', close);
  actions.append(link, ok);
  dialog.append(closeButton, el('p', 'adv-pop-kicker', 'Giveaway · Résultat du tirage'), title, lead, prizes, how,
    safety, actions);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  link.focus();
}
