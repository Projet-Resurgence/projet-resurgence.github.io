// Demande d'autorisation en attente : un bandeau, pour le compte concerné, à sa
// connexion. Rien n'est envoyé (ni MP Discord ni e-mail) : le site affiche.
import { ready, apiFetch } from '../components/auth.js?v=1.0.0';

async function show() {
  if (window.location.pathname.startsWith('/archives-rp')) return;
  const user = await ready();
  if (!user) return;
  const out = await apiFetch('/api/rp-archive/consent-requests');
  const pending = out && out.success && out.data && out.data.pending;
  if (!pending) return;
  const bar = document.createElement('aside');
  bar.setAttribute('role', 'status');
  // Écran étroit : au-dessus des boutons flottants des pages (sommaire).
  const bottom = window.innerWidth < 640 ? '5rem' : '1rem';
  bar.style.cssText = `position:fixed;left:1rem;right:1rem;bottom:${bottom};`
    + 'z-index:40;margin:0 auto;max-width:46rem;'
    + 'display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;justify-content:space-between;padding:.8rem 1rem;'
    + 'border-radius:8px;border:1px solid #c8922a;background:#17130c;color:#f3ead7;font:inherit';
  const text = document.createElement('span');
  text.textContent = `${pending} texte(s) dont vous êtes indiqué comme auteur (action, bilan ou traité) ont été déposés dans les archives RP. `;
  const link = document.createElement('a');
  link.href = '/archives-rp#autorisations';
  link.textContent = 'Dire ce que vous autorisez';
  link.style.cssText = 'color:inherit;font-weight:700';
  text.append(link);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Plus tard';
  close.style.cssText = 'font:inherit;background:transparent;color:inherit;border:1px solid currentColor;border-radius:6px;padding:.2rem .7rem;cursor:pointer';
  // Aucun stockage : le bandeau revient à la page suivante tant qu'il n'y a pas de réponse.
  close.addEventListener('click', () => bar.remove());
  bar.append(text, close);
  document.body.append(bar);
}

show();
