// Invitation de l'Avent par-dessus n'importe quelle page du site public.
// Le geste lui-même vit dans advent-prompt-core.js, partagé avec le tableau de
// bord ; ce fichier ne dit que ce qui est propre au site : sa session, son
// relais, sa feuille de style, et que la page /avent fait déjà tout.
import { ready, getUser, apiFetch } from '../components/auth.js?v=1.0.0';
import { startAdventPrompt } from './advent-prompt-core.js?v=1.0.0';

startAdventPrompt({
  ready,
  getUser,
  apiFetch,
  styleHref: '/styles/advent-prompt.css?v=1.0.1',
  calendarUrl: '/avent',
  skip: () => /^\/avent(\/|$)/.test(window.location.pathname),
}).catch(() => { /* une invitation ratée ne doit jamais casser la page */ });
