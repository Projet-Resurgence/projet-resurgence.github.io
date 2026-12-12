// Invitation de l'Avent par-dessus n'importe quelle page du site public.
// Le geste lui-même vit dans advent-prompt-core.js, partagé avec le tableau de
// bord ; ce fichier ne dit que ce qui est propre au site : sa session, son
// relais, sa feuille de style, et que la page /avent fait déjà tout.
import { ready, getUser, apiFetch } from '../components/auth.js?v=1.0.0';
import { loadEngagement } from '../components/engagement.js';
import { startAdventPrompt } from './advent-prompt-core.js?v=1.3.1';
import { startGiveawayNotice } from './giveaway-notice.js?v=1.0.1';

startAdventPrompt({
  ready: async () => {
    const user = await ready();
    if (!user) return;
    const cmp = await loadEngagement();
    if (!cmp || cmp.getConsent()) return;
    // The native Advent dialog would cover the first-visit banner.
    await new Promise((resolve) => {
      const unsubscribe = cmp.subscribe((decision) => {
        if (decision) {
          unsubscribe();
          resolve();
        }
      });
    });
  },
  getUser,
  apiFetch,
  styleHref: '/styles/advent-prompt.css?v=1.0.2',
  calendarUrl: '/avent',
  skip: () => /^\/avent(\/|$)/.test(window.location.pathname),
}).catch(() => { /* une invitation ratée ne doit jamais casser la page */ })
  // Puis, s'il y a lieu : « vous avez gagné » (jamais par-dessus l'invitation).
  .then(() => startGiveawayNotice({
    ready,
    getUser,
    apiFetch,
    mineUrl: '/api/loyalty/giveaways/mine',
    styleHref: '/styles/advent-prompt.css?v=1.0.2',
    giveawayUrl: (key) => `/giveaways/${encodeURIComponent(key)}`,
  }))
  .catch(() => {});
