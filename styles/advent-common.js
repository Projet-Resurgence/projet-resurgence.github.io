// Calendrier de l'Avent — ce que la page /avent et l'invitation par-dessus le
// site (advent-prompt.js) affichent de la même façon : lots d'une case,
// médias d'une transmission. Un seul rendu, deux usages : deux copies
// finiraient par annoncer des lots différents pour la même case.
//
// Tout texte venant des données passe par textContent ; seul `body_html`, rendu
// côté serveur par content_markdown.py, est injecté tel quel — par l'appelant.

export const fmtNum = new Intl.NumberFormat('fr-FR');

export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** Les lots d'une case : annoncés (`rewards`) avant ouverture, reçus
 *  (`granted`, réponse de la réclamation) après. */
export function describeRewards(rewards, granted, currency = 'Éclats') {
  const box = el('div', 'sig-rewards');
  const items = granted
    ? [
      ...(granted.points ? [{ kind: 'points', points: granted.points }] : []),
      ...(granted.items || []).map((i) => ({ kind: 'item', name: i.name, serial: i.serial_no, limit: i.edition_limit })),
      ...(granted.converted || []).map((i) => ({ kind: 'converted', name: i.name, points: i.points })),
      ...((granted.completion && granted.completion.items) || []).map((i) => ({ kind: 'item', name: `Complet ! ${i.name}`, rarity: 'legendaire' })),
      ...(granted.giveaways || []).map((g) => ({ kind: 'giveaway', name: g.title, entered: g.entered, reason: g.reason })),
    ]
    : (rewards || []).map((r) => {
      if (r.kind === 'points') return { kind: 'points', points: r.points };
      if (r.kind === 'giveaway_entry') return { kind: 'giveaway', name: r.giveaway.title, entered: true };
      return { kind: 'item', name: r.collectible.name, rarity: r.collectible.rarity, type: r.collectible.type_label };
    });
  for (const r of items) {
    if (r.kind === 'points') box.append(el('span', 'sig-reward is-points', `+${fmtNum.format(r.points)} ${currency}`));
    else if (r.kind === 'item') {
      const label = r.serial ? `${r.name} · n°${r.serial}/${r.limit}` : r.name;
      box.append(el('span', `sig-reward is-item${r.rarity ? ` rarity-${r.rarity}` : ''}`, label));
    } else if (r.kind === 'giveaway') {
      // Une participation au tirage — gratuite, une par compte. Hors période,
      // la case s'ouvre quand même : on dit pourquoi il n'y a pas de participation.
      box.append(el('span', `sig-reward is-giveaway${r.entered ? '' : ' is-converted'}`,
        r.entered ? `Participation au tirage : ${r.name}`
          : `${r.name} : ${{ organizer: 'vous organisez ce tirage', discord_required: 'liez votre Discord pour participer' }[r.reason] || 'tirage clos'}, pas de participation`));
    } else if (r.kind === 'converted') {
      box.append(el('span', 'sig-reward is-converted', `${r.name} déjà possédé : +${r.points} ${currency}`));
    }
  }
  return box;
}

/** Les médias d'une case ouverte : lecteur audio (la bande originale), image. */
export function mediaNodes(media) {
  const nodes = [];
  for (const m of media || []) {
    if (m.kind === 'audio') {
      const fig = el('figure', 'sig-audio');
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.src = `/api/loyalty/media/${encodeURIComponent(m.key)}`;
      fig.append(el('figcaption', null, m.title), audio);
      nodes.push(fig);
    } else if (m.kind === 'image') {
      const img = document.createElement('img');
      img.src = `/api/loyalty/media/${encodeURIComponent(m.key)}`;
      img.alt = m.title || '';
      img.loading = 'lazy';
      nodes.push(img);
    }
  }
  return nodes;
}

/** UX uniquement : l'autorisation de la destination reste celle du serveur. */
export function isShopUnlock(key, position) {
  return key === 'avent-2026' && Number(position) === 12;
}

/**
 * La boutique du jeu dans l'environnement courant, jamais une adresse en dur :
 * la préproduction ne renvoie pas vers la production. Le site public lit
 * l'origine du tableau de bord dans /env.js (`dashboardUrl`, réglée par
 * RESURGENCE_WEB_DASHBOARD_PUBLIC_URL) ; le tableau de bord n'en donne pas et
 * garde donc un lien relatif à sa propre origine. Sans /env.js, le lien reste
 * relatif : cassé au pire, jamais vers un autre environnement.
 */
export function shopUrl() {
  const env = window.PR_ENV || {};
  const game = typeof env.dashboardUrl === 'string' ? env.dashboardUrl.replace(/\/+$/, '') : '';
  return `${game}/collection#boutique`;
}

export function shopLink(label, cls) {
  const link = el('a', cls, label);
  link.href = shopUrl();
  return link;
}

/** Confirmation après succès uniquement ; les lots restent dans la fenêtre dessous. */
export function showShopUnlock(prompt = false) {
  const dialog = el('dialog', prompt ? 'adv-pop' : 'sig-dialog');
  dialog.setAttribute('aria-labelledby', 'advent-shop-unlock-title');
  const title = el('h2', prompt ? 'adv-pop-title' : 'sig-dialog-title', 'Vous avez débloqué la boutique !');
  title.id = 'advent-shop-unlock-title';
  const lead = el('p', prompt ? 'adv-pop-lead' : 'sig-dialog-body',
    'Découvrez les collections de Projet Résurgence, dépensez vos Éclats et personnalisez votre profil et votre messagerie avec des récompenses exclusivement cosmétiques.');
  const actions = el('div', prompt ? 'adv-pop-actions' : 'sig-dialog-actions');
  const discover = shopLink('Découvrir la boutique', prompt ? 'adv-pop-btn is-primary' : 'sig-btn');
  const next = el('button', prompt ? 'adv-pop-btn is-ghost' : 'sig-btn sig-btn-ghost', 'Continuer');
  next.type = 'button';
  next.addEventListener('click', () => dialog.close());
  actions.append(discover, next);
  dialog.append(title, lead, actions);
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  const host = !prompt && document.querySelector('.sig-page') || document.body;
  host.append(dialog);
  dialog.showModal();
  discover.focus();
}
