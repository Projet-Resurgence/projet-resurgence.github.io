// Calendrier de l'Avent — « Le Signal ».
//
// Le serveur a déjà rendu la grille publique (accroches des cases verrouillées).
// Ici : l'état du joueur, l'ouverture d'une case, le ravitaillement, les paliers.
// Tout texte venant des données passe par textContent ; seul `body_html`, rendu
// côté serveur par content_markdown.py (le seul moteur du site), est injecté tel quel.
import { ready, apiFetch, login } from '../components/auth.js?v=1.0.0';
import { el, fmtNum, describeRewards as rewardsFor, mediaNodes, isShopUnlock, shopLink, showShopUnlock } from './advent-common.js?v=1.2.1';

const root = document.querySelector('.sig-page');
const KEY = root.dataset.eventKey;
const CURRENCY = root.dataset.currency || 'Éclats';
const $ = (sel, el = root) => el.querySelector(sel);

let state = null;      // dernière projection reçue
let signedIn = false;
let busy = false;

const fmtDate = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  timeZone: 'Europe/Paris',
});

function stateLabel(s) {
  return {
    locked: 'Brouillé', open: 'À capter', catch_up: 'À rattraper', claimed: 'Capté',
    missed: 'Expirée', closed: 'Terminé',
  }[s] || 'Capté';
}

// ── Rendu ──────────────────────────────────────────────────────────────────

function renderGrid() {
  const grid = $('[data-grid]');
  grid.replaceChildren();
  for (const slot of state.slots) {
    const li = el('li', `sig-slot is-${slot.state}`);
    li.dataset.position = slot.position;
    const btn = el('button', 'sig-slot-btn');
    btn.type = 'button';
    btn.dataset.open = slot.position;
    if (slot.state === 'locked') btn.setAttribute('aria-disabled', 'true');
    btn.append(
      el('span', 'sig-slot-num', String(slot.position).padStart(2, '0')),
      el('span', 'sig-slot-freq', slot.frequency || '— MHz'),
      el('span', 'sig-slot-state', stateLabel(slot.state)),
    );
    if (slot.teaser) btn.append(el('span', 'sig-slot-teaser', slot.teaser));
    btn.setAttribute('aria-label',
      `Case ${slot.position} — ${stateLabel(slot.state)}` +
      (slot.state === 'locked' ? `, s'ouvre ${fmtDate.format(new Date(slot.unlocks_at))}` : ''));
    li.append(btn);
    grid.append(li);
  }
  const opened = state.slots.filter((s) => s.state !== 'locked').length;
  const needle = $('[data-needle]');
  if (needle) needle.style.setProperty('--sig-pos', String(Math.max(opened - 1, 0) / Math.max(state.slots.length - 1, 1)));
}

function renderStatus() {
  const line = $('[data-status]');
  if (state.next_unlock_at) {
    line.replaceChildren('Prochaine transmission : ', el('time', null, fmtDate.format(new Date(state.next_unlock_at))));
  } else {
    line.textContent = 'Toutes les fréquences sont ouvertes.';
  }
  const wallet = $('[data-wallet]');
  const loginBtn = $('[data-login]');
  if (signedIn && state.wallet) {
    wallet.hidden = false;
    loginBtn.hidden = true;
    $('[data-balance]').textContent = fmtNum.format(state.wallet.balance);
  } else {
    wallet.hidden = true;
    loginBtn.hidden = false;
  }
}

const fmtMult = (m) => '×' + Number(m).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function renderDaily() {
  const box = $('[data-daily]');
  const d = state.daily;
  if (!signedIn || !d || !d.enabled) { box.hidden = true; return; }
  box.hidden = false;
  const btn = $('[data-daily-claim]');
  const text = $('[data-daily-text]');
  const today = d.reward_today;
  if (d.claimed_today) {
    btn.disabled = true;
    btn.textContent = 'Récupéré';
    text.textContent = `Série : ${plural(d.streak, 'jour', 'jours')}. Prochain ravitaillement ${fmtDate.format(new Date(d.next_claim_at))}.`;
  } else {
    btn.disabled = false;
    btn.textContent = `Récupérer +${today ? today.points : d.points}`;
    if (today && d.multiplier != null) {
      text.textContent = `Aujourd'hui : +${today.base_points} ${CURRENCY} (${fmtMult(today.multiplier)}, série de ${plural(today.streak, 'jour', 'jours')})` +
        (today.bonus_points ? ` + ${today.bonus_points} de bonus de série.` : '.');
    } else {
      text.textContent = d.next_bonus_in === 0
        ? `Bonus de série aujourd'hui : +${d.streak_bonus} ${CURRENCY} en plus.`
        : `Revenez chaque jour : bonus de +${d.streak_bonus} ${CURRENCY} tous les ${d.streak_days} jours.`;
    }
  }
  renderDailyProgress(d);
}

/** Multiplicateur et bonus de série : tout vient du serveur (`daily.status`),
 *  la page n'invente aucun montant. Un PR_API antérieur au multiplicateur
 *  n'envoie pas ces champs : le bloc reste alors masqué. */
function renderDailyProgress(d) {
  const body = $('[data-daily-progress]');
  if (d.multiplier == null || !d.reward_next) { body.hidden = true; return; }
  body.hidden = false;
  const step = d.multiplier_step_days;
  const maxSteps = Math.round((d.multiplier_max - 1) * 10);
  const reached = Math.round((d.multiplier - 1) * 10);
  $('[data-daily-streak]').textContent = plural(d.streak, 'jour', 'jours');
  $('[data-daily-mult]').textContent = fmtMult(d.multiplier);
  $('[data-daily-mult-box]').classList.toggle('is-max', d.multiplier_max_reached);

  const steps = $('[data-daily-steps]');
  steps.replaceChildren(...Array.from({ length: maxSteps + 1 }, (_, i) => {
    const li = el('li', 'sig-mult-step' + (i <= reached ? ' is-reached' : ''));
    li.append(el('span', 'sig-mult-step-value', fmtMult(1 + i / 10)),
              el('span', 'sig-mult-step-day', i === 0 ? 'Jour 1' : `Jour ${i * step}`));
    if (i === reached) li.setAttribute('aria-current', 'step');
    return li;
  }));

  const tier = $('[data-daily-tier]');
  if (d.multiplier_max_reached) {
    tier.textContent = `Multiplicateur maximal atteint : ${fmtMult(d.multiplier_max)} sur chaque ravitaillement tant que la série continue.`;
  } else {
    const nextMult = fmtMult(d.multiplier + 0.1);
    tier.textContent = `Prochain palier ${nextMult} dans ${plural(d.next_tier_in, 'ravitaillement', 'ravitaillements')}` +
      `, maximum ${fmtMult(d.multiplier_max)} au jour ${d.multiplier_max_streak}.`;
  }
  const next = d.reward_next;
  $('[data-daily-next]').textContent = `Demain, si la série continue : +${next.points} ${CURRENCY}` +
    (next.bonus_points ? ` (dont bonus de série +${next.bonus_points})` : '') + '.';

  // Bonus de série : jours faits dans le cycle en cours, aujourd'hui repéré.
  const cycle = d.streak_days;
  const justGot = d.claimed_today && d.streak > 0 && d.streak % cycle === 0;
  const done = justGot ? cycle : d.bonus_progress;
  $('[data-daily-bonus-amount]').textContent = `+${d.streak_bonus} ${CURRENCY}`;
  const week = $('[data-daily-week]');
  week.setAttribute('aria-label', `Bonus de série : ${done} jour${done > 1 ? 's' : ''} sur ${cycle}`);
  week.replaceChildren(...Array.from({ length: cycle }, (_, i) => {
    const li = el('li', 'sig-bonus-day' + (i < done ? ' is-done' : '') +
      (!d.claimed_today && i === done ? ' is-today' : '') + (i === cycle - 1 ? ' is-bonus' : ''));
    li.setAttribute('aria-hidden', 'true');
    return li;
  }));
  $('[data-daily-bonus-text]').textContent = justGot
    ? `Bonus de série obtenu aujourd'hui : +${d.streak_bonus} ${CURRENCY}.`
    : d.next_bonus_in === 0
      ? `Le ravitaillement d'aujourd'hui donne le bonus de série.`
      : `Au ${cycle}e jour de série, +${d.streak_bonus} ${CURRENCY} en plus — encore ${plural(cycle - done, 'jour', 'jours')}.`;
}

function renderCommunity() {
  const c = state.community;
  if (!c) return;
  const goal = (c.goals || [])[0];
  $('[data-community-total]').textContent = fmtNum.format(c.total_claims);
  $('[data-community-participants]').textContent = fmtNum.format(c.participants);
  const list = $('[data-tiers]');
  list.replaceChildren();
  if (!goal) return;
  const max = Math.max(...goal.tiers.map((t) => t.threshold), 1);
  const bar = $('[data-community-bar]');
  bar.setAttribute('aria-valuemax', String(max));
  bar.setAttribute('aria-valuenow', String(c.total_claims));
  $('[data-community-fill]').style.width = `${Math.min(100, (c.total_claims / max) * 100)}%`;
  for (const tier of goal.tiers) {
    const li = el('li', `sig-tier${tier.reached ? ' is-reached' : ''}`);
    li.style.setProperty('--sig-at', String(tier.threshold / max));
    li.append(el('span', 'sig-tier-threshold', fmtNum.format(tier.threshold)), el('span', 'sig-tier-title', tier.title));
    if (tier.reached && tier.description_html) {
      const d = el('div', 'sig-tier-desc pr-content');
      d.innerHTML = tier.description_html; // rendu serveur (content_markdown.py)
      li.append(d);
    }
    if (tier.claimable) {
      const b = el('button', 'sig-btn sig-btn-small', 'Récupérer');
      b.type = 'button';
      b.addEventListener('click', () => claimTier(tier.id, b));
      li.append(b);
    } else if (tier.claimed) {
      li.append(el('span', 'sig-tier-done', 'Récupéré'));
    }
    list.append(li);
  }
}

function renderCompletion() {
  const box = $('[data-completion]');
  const c = state.completion;
  if (!c || !c.rewards || !c.rewards.length) { box.hidden = true; return; }
  const names = c.rewards.map((r) => (r.kind === 'points' ? `${r.points} ${CURRENCY}` : r.collectible.name)).join(' + ');
  const total = state.slots.length;
  box.hidden = false;
  box.replaceChildren(
    el('strong', null, `Captez les ${total} transmissions`),
    ` (chacune dans son délai) : ${names}.`,
    signedIn && state.claimed_count !== null && state.claimed_count !== undefined
      ? el('span', 'sig-complete-count', ` ${state.claimed_count} / ${total}`) : '',
  );
}

function renderAll() {
  renderCompletion();
  renderGrid();
  renderStatus();
  renderDaily();
  renderCommunity();
}

// ── Transmission (dialogue) ────────────────────────────────────────────────

function describeRewards(rewards, granted) {
  return rewardsFor(rewards, granted, CURRENCY);
}

function openSlot(position) {
  const slot = state.slots.find((s) => s.position === position);
  const dialog = $('[data-dialog]');
  const claimBtn = $('[data-dialog-claim]');
  const msg = $('[data-dialog-msg]');
  msg.textContent = '';
  $('[data-dialog-shop]').replaceChildren();
  if (signedIn && slot.state === 'claimed' && isShopUnlock(KEY, position)) {
    $('[data-dialog-shop]').append(shopLink('Accéder à la boutique', 'sig-btn'));
  }
  $('[data-dialog-media]').replaceChildren();
  $('[data-dialog-rewards]').replaceChildren();
  $('[data-dialog-body]').replaceChildren();
  $('[data-dialog-kicker]').textContent = `Transmission n°${position}${slot.frequency ? ` · ${slot.frequency}` : ''}`;

  if (slot.state === 'locked') {
    $('[data-dialog-title]').textContent = 'Signal brouillé';
    $('[data-dialog-body]').append(el('p', null, `Cette fréquence s'ouvrira ${fmtDate.format(new Date(slot.unlocks_at))}.`));
    if (slot.teaser) $('[data-dialog-body]').append(el('p', 'sig-muted', slot.teaser));
    claimBtn.hidden = true;
  } else {
    $('[data-dialog-title]').textContent = slot.title || `Transmission n°${position}`;
    const body = $('[data-dialog-body]');
    body.innerHTML = slot.body_html || ''; // rendu serveur (content_markdown.py)
    $('[data-dialog-media]').append(...mediaNodes(slot.media));
    $('[data-dialog-rewards]').append(describeRewards(slot.rewards, slot.granted));
    if (slot.state === 'claimed') {
      claimBtn.hidden = true;
      msg.textContent = slot.was_catch_up ? 'Transmission captée (en rattrapage).' : 'Transmission captée.';
    } else if (slot.state === 'missed' || slot.state === 'closed') {
      claimBtn.hidden = true;
      msg.textContent = slot.state === 'missed' && slot.expired_at
        ? `Cette transmission a expiré ${fmtDate.format(new Date(slot.expired_at))} : elle reste lisible, mais ne se capte plus.`
        : 'Cette transmission ne peut plus être captée.';
    } else if (!signedIn) {
      claimBtn.hidden = false;
      claimBtn.textContent = 'Se connecter pour capter';
      claimBtn.onclick = () => login();
    } else {
      claimBtn.hidden = false;
      claimBtn.disabled = false;
      claimBtn.textContent = slot.state === 'catch_up' ? 'Rattraper la transmission' : 'Capter la transmission';
      claimBtn.onclick = () => claimSlot(position, claimBtn, msg);
      // La borne est exclue : on l'annonce telle que le serveur l'applique.
      if (slot.claimable_until) msg.textContent = `À capter avant ${fmtDate.format(new Date(slot.claimable_until))}.`;
    }
  }
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
}

async function claimSlot(position, btn, msg) {
  if (busy) return;
  busy = true;
  btn.disabled = true;
  msg.textContent = 'Accord de la fréquence…';
  try {
    const res = await apiFetch(`/api/loyalty/event/${encodeURIComponent(KEY)}/slots/${position}/claim`, { method: 'POST' });
    if (res && res.success) {
      root.classList.add('is-celebrating');
      setTimeout(() => root.classList.remove('is-celebrating'), 1600);
      $('[data-dialog-rewards]').replaceChildren(describeRewards(null, res.data.granted));
      msg.textContent = res.data.already_claimed ? 'Déjà captée — rien de plus à récupérer.' : 'Transmission captée !';
      btn.hidden = true;
      if (isShopUnlock(KEY, position)) {
        $('[data-dialog-shop]').replaceChildren(shopLink('Accéder à la boutique', 'sig-btn'));
        if (!res.data.already_claimed) showShopUnlock();
      }
      await refresh();
    } else {
      msg.textContent = (res && (res.error || res.message)) || 'La transmission a échoué. Réessayez.';
      btn.disabled = false;
      if (res && res.code === 'account_required') signedIn = false;
    }
  } catch (e) {
    msg.textContent = 'Connexion perdue. Rechargez la page avant de réessayer.';
  } finally {
    busy = false;
  }
}

async function claimDaily() {
  if (busy) return;
  busy = true;
  const btn = $('[data-daily-claim]');
  const hadFocus = document.activeElement === btn;
  btn.disabled = true;
  try {
    const res = await apiFetch('/api/loyalty/daily/claim', { method: 'POST' });
    if (!res || !res.success) $('[data-daily-text]').textContent = (res && res.error) || 'Échec. Réessayez plus tard.';
    await refresh();
    // Le bouton désactivé perd le focus : il passe au message (annoncé, aria-live),
    // sinon le clavier repartirait du haut de la page.
    if (hadFocus && btn.disabled) {
      const text = $('[data-daily-text]');
      text.tabIndex = -1;
      text.focus();
    }
  } finally {
    busy = false;
  }
}

async function claimTier(tierId, btn) {
  if (busy) return;
  busy = true;
  btn.disabled = true;
  try {
    const res = await apiFetch(`/api/loyalty/tiers/${tierId}/claim`, { method: 'POST' });
    if (!res || !res.success) btn.replaceWith(el('span', 'sig-tier-done', (res && res.error) || 'Échec.'));
    await refresh();
  } finally {
    busy = false;
  }
}

// ── Données ────────────────────────────────────────────────────────────────

async function refresh() {
  const res = await apiFetch(`/api/loyalty/event/${encodeURIComponent(KEY)}`);
  if (!res || !res.success) {
    if (!state) $('[data-status]').textContent = "Le signal n'est pas encore capté. Revenez le 1er décembre.";
    return;
  }
  state = res.data;
  signedIn = Boolean(state.signed_in);
  renderAll();
}

root.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open]');
  if (btn && state) openSlot(Number(btn.dataset.open));
});
$('[data-login]').addEventListener('click', () => login());
$('[data-daily-claim]').addEventListener('click', claimDaily);

ready().then(refresh);
// Une case s'ouvre à minuit : on se recale toutes les minutes tant que la page est visible.
setInterval(() => { if (!document.hidden && !busy && state) refresh(); }, 60_000);
