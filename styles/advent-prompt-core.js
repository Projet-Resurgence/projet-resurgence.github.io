// Invitation « Une transmission vous attend » — le cœur, commun au site public
// et au tableau de bord (demande du 2026-12-01).
//
// Quand un joueur connecté arrive sur une page et qu'une case du calendrier de
// l'Avent est à capter — celle du jour ou un rattrapage —, une fenêtre lui
// propose de l'ouvrir SUR PLACE : la réclamation part d'ici, le contenu de la
// transmission (texte, piste audio, lots reçus) s'affiche dans la même
// fenêtre, sans quitter la page. Ensuite seulement : « Voir le calendrier de
// l'Avent complet », ou la case suivante s'il en reste.
//
// Ne harcèle pas : « Plus tard » mémorise les cases présentées, et la fenêtre
// ne revient que lorsqu'une NOUVELLE case devient capturable. Rien ne
// s'affiche pour un visiteur anonyme, ni quand l'API ne répond pas.
//
// CE FICHIER EST COPIÉ OCTET POUR OCTET dans Game-Dashboard/static/js/advent/
// (tests/regression/test_advent_prompt_is_shared.py). Tout ce qui diffère d'un
// site à l'autre — session, appel d'API, adresse du calendrier, page à éviter —
// arrive par `startAdventPrompt(options)`, jamais par une modification ici.
import { el, describeRewards, mediaNodes, isShopUnlock, shopLink, showShopUnlock } from './advent-common.js?v=1.2.1';

const SEEN_KEY = 'pr-advent-prompt-seen';

function seen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch (e) { return new Set(); }
}

function remember(positions) {
  try {
    const all = seen();
    positions.forEach((p) => all.add(p));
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

const state = { key: null, title: null, currency: 'Éclats', queue: [], busy: false };
const site = { apiFetch: null, calendarUrl: '/avent' };

function slotLabel(slot) {
  return `Transmission n°${slot.position}${slot.frequency ? ` · ${slot.frequency}` : ''}`;
}

function buildDialog() {
  const dialog = el('dialog', 'adv-pop');
  dialog.setAttribute('aria-labelledby', 'adv-pop-title');
  dialog.innerHTML = `
    <button type="button" class="adv-pop-close" data-close aria-label="Fermer">×</button>
    <p class="adv-pop-kicker" data-kicker></p>
    <h2 class="adv-pop-title" id="adv-pop-title" data-title></h2>
    <p class="adv-pop-lead" data-lead></p>
    <div class="adv-pop-media" data-media></div>
    <div class="adv-pop-body pr-content" data-body></div>
    <div class="adv-pop-rewards" data-rewards></div>
    <p class="adv-pop-msg" data-msg role="status"></p>
    <div class="adv-pop-actions" data-actions></div>`;
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) later();            // clic sur le fond
    if (e.target.closest('[data-close]')) later();
  });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); later(); });   // Échap
  document.body.append(dialog);
  return dialog;
}

let dialog = null;
const q = (sel) => dialog.querySelector(sel);

function button(label, cls, onClick) {
  const b = el('button', `adv-pop-btn ${cls || ''}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function calendarLink(primary) {
  const a = el('a', `adv-pop-btn ${primary ? 'is-primary' : 'is-ghost'}`, 'Voir le calendrier de l\'Avent complet');
  a.href = site.calendarUrl;
  return a;
}

function later() {
  remember(state.queue.map((s) => s.position));
  close();
}

function close() {
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) dialog.close(); else dialog.removeAttribute('open');
}

const deadlineFormat = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
});
const deadlineLabel = (iso) => `${deadlineFormat.format(new Date(iso))}`;

/** Étape 1 : l'invitation. */
function showInvite() {
  const slot = state.queue[0];
  const others = state.queue.length - 1;
  const catchUp = slot.state === 'catch_up';
  q('[data-kicker]').textContent = `Calendrier de l'Avent · ${state.title || 'Le Signal'}`;
  q('[data-title]').textContent = catchUp ? 'Une transmission à rattraper' : 'Une nouvelle transmission vous attend';
  q('[data-lead]').replaceChildren(
    el('strong', null, slotLabel(slot)),
    slot.teaser ? el('span', 'adv-pop-teaser', ` — ${slot.teaser}`) : '',
    others > 0 ? el('span', 'adv-pop-more', ` (et ${others} autre${others > 1 ? 's' : ''} à capter)`) : '',
    // Fenêtre de rattrapage : dire jusqu'à quand, tel que le serveur l'appliquera (borne exclue).
    slot.claimable_until ? el('span', 'adv-pop-deadline', ` À capter avant ${deadlineLabel(slot.claimable_until)}.`) : '',
  );
  q('[data-media]').replaceChildren();
  q('[data-body]').replaceChildren();
  q('[data-rewards]').replaceChildren();
  if ((slot.rewards || []).length) {
    q('[data-rewards]').append(el('span', 'adv-pop-rewards-label', 'À la clé :'), describeRewards(slot.rewards, null, state.currency));
  }
  q('[data-msg]').textContent = '';
  q('[data-actions]').replaceChildren(
    button(catchUp ? 'Rattraper la transmission' : 'Capter la transmission', 'is-primary', () => claim(slot)),
    button('Plus tard', 'is-ghost', later),
  );
  focusPrimary();
}

/** Étape 2 : la transmission captée, sur place. */
function showOpened(slot, granted, already) {
  q('[data-kicker]').textContent = slotLabel(slot);
  q('[data-title]').textContent = slot.title || `Transmission n°${slot.position}`;
  q('[data-lead]').replaceChildren();
  q('[data-media]').replaceChildren(...mediaNodes(slot.media));
  q('[data-body]').innerHTML = slot.body_html || ''; // rendu serveur (content_markdown.py)
  q('[data-rewards]').replaceChildren(describeRewards(null, granted, state.currency));
  q('[data-msg]').textContent = already ? 'Déjà captée — rien de plus à récupérer.' : 'Transmission captée !';
  const rest = state.queue.length;
  q('[data-actions]').replaceChildren(
    calendarLink(rest === 0),
    ...(rest > 0 ? [button(`Capter la suivante (${rest})`, 'is-primary', showInvite)] : []),
  );
  focusPrimary();
  dialog.classList.add('is-celebrating');
  setTimeout(() => dialog && dialog.classList.remove('is-celebrating'), 1600);
}

async function claim(slot) {
  if (state.busy) return;
  state.busy = true;
  const msg = q('[data-msg]');
  msg.textContent = 'Accord de la fréquence…';
  q('[data-actions]').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    const res = await site.apiFetch(`/api/loyalty/event/${encodeURIComponent(state.key)}/slots/${slot.position}/claim`, { method: 'POST' });
    if (res && res.success) {
      state.queue = state.queue.filter((s) => s.position !== slot.position);
      remember([slot.position]);
      showOpened(slot, res.data.granted, res.data.already_claimed);
      for (const action of res.data.actions || []) {
        if (isShopUnlock(state.key, slot.position) && action.href === '/collection#boutique') continue;
        // Only same-origin relative links from the authenticated relay.
        if (typeof action.href !== 'string' || !action.href.startsWith('/') || action.href.startsWith('//')) continue;
        const link = document.createElement('a');
        link.className = 'adv-pop-btn is-primary';
        link.textContent = action.label;
        link.href = action.href;
        q('[data-actions]').appendChild(link);
      }
      if (isShopUnlock(state.key, slot.position)) {
        q('[data-actions]').append(shopLink('Accéder à la boutique', 'adv-pop-btn is-primary'));
        if (!res.data.already_claimed) showShopUnlock(true);
      }
      window.dispatchEvent(new CustomEvent('loyalty:claimed'));
    } else {
      msg.textContent = (res && (res.error || res.message)) || 'La transmission a échoué. Réessayez depuis le calendrier.';
      q('[data-actions]').replaceChildren(calendarLink(true), button('Fermer', 'is-ghost', later));
    }
  } catch (e) {
    msg.textContent = 'Connexion perdue. Réessayez depuis le calendrier.';
    q('[data-actions]').replaceChildren(calendarLink(true), button('Fermer', 'is-ghost', later));
  } finally {
    state.busy = false;
  }
}

/** Le focus va à l'action principale, pas à la croix de fermeture. */
function focusPrimary() {
  const target = q('[data-actions] .is-primary') || q('[data-actions] .adv-pop-btn');
  if (target) target.focus();
}

/**
 * Ouvre l'invitation s'il y a une case jamais présentée à capter.
 *
 * options.ready()       promesse résolue quand la session est connue ;
 * options.getUser()     le joueur connecté, ou null ;
 * options.apiFetch(url, init)  appel JSON au relais du site (même origine) ;
 * options.styleHref     la feuille advent-prompt.css de ce site ;
 * options.calendarUrl   l'adresse du calendrier complet ;
 * options.skip()        vrai quand la page ne doit rien proposer.
 */
export async function startAdventPrompt(options) {
  if (options.skip && options.skip()) return;
  await options.ready();
  if (!options.getUser()) return;
  site.apiFetch = options.apiFetch;
  site.calendarUrl = options.calendarUrl || '/avent';
  const res = await site.apiFetch('/api/loyalty/prompt');
  const data = res && res.success && res.data;
  const claimable = (data && data.claimable) || [];
  const already = seen();
  // N'insiste que si une case n'a jamais été présentée : « Plus tard » vaut
  // jusqu'à la prochaine ouverture.
  if (!claimable.length || claimable.every((s) => already.has(s.position))) return;
  state.key = data.event_key;
  state.title = data.title;
  state.queue = claimable;
  const currency = document.querySelector('[data-currency]');
  if (currency && currency.dataset.currency) state.currency = currency.dataset.currency;
  await loadStyle(options.styleHref);
  dialog = buildDialog();
  showInvite();
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  focusPrimary();
}

export const __test = { seen, remember, SEEN_KEY };
