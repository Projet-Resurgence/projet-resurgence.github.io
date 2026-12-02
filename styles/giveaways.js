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
      const enter = node.querySelector('[data-enter]');
      if (enter) {
        // Giveaway à participation directe : un geste, gratuit, une fois.
        enter.hidden = false;
        enter.addEventListener('click', async () => {
          enter.disabled = true;
          const answer = await apiFetch(`/api/loyalty/giveaways/${encodeURIComponent(enter.dataset.enter)}/enter`, { method: 'POST' });
          if (answer && answer.success) {
            enter.remove();
            out.textContent = '✓ Vous participez à ce tirage.';
          } else {
            enter.disabled = false;
            out.textContent = (answer && answer.error) || 'La participation n\'a pas pu être enregistrée. Réessayez.';
          }
          out.hidden = false;
        });
      } else if (node.closest('.is-open') || node.matches('header')) {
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
