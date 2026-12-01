// Giveaways : ce qui dépend du joueur connecté — sa participation, son gain —
// arrive après le rendu serveur, par le relais (no-store). Dates en heure locale.
import { ready, getUser, apiFetch } from '../components/auth.js?v=1.0.0';

const fmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
document.querySelectorAll('time[data-local]').forEach((t) => {
  const d = new Date(t.getAttribute('datetime'));
  if (!Number.isNaN(d.getTime())) t.textContent = fmt.format(d);
});

const DELIVERY = { pending: 'vous serez contacté par l\'administration', contacted: 'l\'administration vous a contacté',
  delivered: 'gain remis' };

async function main() {
  await ready();
  if (!getUser()) return;
  const res = await apiFetch('/api/loyalty/giveaways/mine');
  const mine = new Map(((res && res.success && res.data && res.data.giveaways) || []).map((g) => [g.key, g]));
  document.querySelectorAll('[data-giveaway]').forEach((node) => {
    const g = mine.get(node.dataset.giveaway);
    const out = node.querySelector('[data-mine]');
    if (!out) return;
    if (!g) {
      if (node.closest('.is-open') || node.matches('header')) {
        out.textContent = 'Vous ne participez pas à ce tirage.';
        out.hidden = false;
      }
      return;
    }
    out.textContent = g.won ? `🎉 Vous avez gagné — ${DELIVERY[g.delivery] || 'suivi en cours'}.`
      : g.entry === 'excluded' ? 'Votre participation a été exclue.' : '✓ Vous participez à ce tirage.';
    out.classList.toggle('is-winner', g.won);
    out.hidden = false;
  });
}

main().catch(() => { /* la page reste complète sans la participation */ });
