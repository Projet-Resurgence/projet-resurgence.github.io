# resurgence-web — instructions agent

Site public Flask ; contenu règles/univers/forum RP dans PR_API, rendu serveur unique content_markdown.py.
Pas deuxième renderer JS ; images persistantes dans volume content_uploads, pas couche image.
Calendrier `/calendrier` : mutations réservées administrateur et scopes service appropriés.
Connexion générique WebAuth, retours validés ; association Discord distincte.
CMP/SDK DevHub : config propre au site/environnement ; zéro traceur facultatif avant accord.
Contrôler cache réellement servi et révision des assets, Cloudflare peut masquer modification locale.
Guide commandes bots généré par script racine, jamais recopié à la main ni commandes staff exposées.
Conserver garde autorisations, CSRF, allowlists médias et CSP cohérentes.
UI : banc isolé racine, avant/après, captures ouvertes desktop/narrow avec comptes concernés.

Référence détaillée : `docs/agent-reference.md`, seulement sections nécessaires.
Dans monorepo, compléter avec AGENTS.md racine et skills `.agents/skills/resurgence-*`.
Préserver modifications présentes, secrets, autorisations et données persistantes.
