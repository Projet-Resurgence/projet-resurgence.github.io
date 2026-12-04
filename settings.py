"""Environment configuration for the resurgence-web service.

All values come from the root .env via docker-compose — no per-service .env.
"""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

SECRET_KEY = os.getenv("RESURGENCE_WEB_SECRET_KEY", os.urandom(32).hex())

# ── Centralized WebAuth SSO (same pattern as the Game Dashboard) ──
WEBAUTH_URL = os.getenv("RESURGENCE_WEB_WEBAUTH_URL", "http://webauth:5002").rstrip("/")
WEBAUTH_PUBLIC_URL = os.getenv(
    "RESURGENCE_WEB_WEBAUTH_PUBLIC_URL", "https://auth.projet-resurgence.fr"
).rstrip("/")
PUBLIC_URL = os.getenv(
    "RESURGENCE_WEB_PUBLIC_URL", "https://projet-resurgence.fr"
).rstrip("/")
SSO_COOKIE_NAME = os.getenv("RESURGENCE_WEB_SSO_COOKIE_NAME", "pr_sso_token")

JWT_SECRET = os.getenv("RESURGENCE_WEB_JWT_SECRET", os.urandom(32).hex())
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_HOURS = 24

# MUST stay the internal Docker hostname: the external URL goes through
# Cloudflare, which challenges server-to-server requests.
PR_API_URL = os.getenv("RESURGENCE_WEB_PR_API_URL", "http://pr-api:5000").rstrip("/")

# ── Origins the *browser* talks to ──────────────────────────────────────────
# PR_API_URL above is the internal Docker hostname and is unreachable from a
# page. Anything the client fetches needs the public origin instead, which
# differs per environment — so it is served to the page as window.PR_ENV by the
# /env.js route rather than baked into the static HTML. Rule 10 in the root
# CLAUDE.md: never hardcode an environment URL in code.
PR_API_PUBLIC_URL = os.getenv(
    "RESURGENCE_WEB_PR_API_PUBLIC_URL", "https://api.projet-resurgence.fr"
).rstrip("/")
MAP_PUBLIC_URL = os.getenv(
    "RESURGENCE_WEB_MAP_PUBLIC_URL", "https://map.projet-resurgence.fr"
).rstrip("/")
# Le tableau de bord, où se remplit la fiche de pays et où se joue un pays
# accepté : le parcours d'entrée en jeu du guide y renvoie (site#12).
DASHBOARD_PUBLIC_URL = os.getenv(
    "RESURGENCE_WEB_DASHBOARD_PUBLIC_URL", "https://play.projet-resurgence.fr"
).rstrip("/")
PR_API_CLIENT_ID = os.getenv("RESURGENCE_WEB_PR_API_CLIENT_ID", "resurgence-web")
PR_API_CLIENT_SECRET = os.getenv("RESURGENCE_WEB_PR_API_CLIENT_SECRET", "")

# ── Editorial content (règlement / univers / forum RP) ──────────────────────
# Images pasted into the editor are written here and served back at /uploads/.
# In Docker this is the `content_uploads` named volume; the container is
# recreated on every deploy, so anything written outside a volume is lost.
UPLOADS_DIR = Path(
    os.getenv("RESURGENCE_WEB_UPLOADS_DIR", str(BASE_DIR / "uploads"))
).resolve()

MAX_UPLOAD_BYTES = int(os.getenv("RESURGENCE_WEB_MAX_UPLOAD_BYTES", 8 * 1024 * 1024))

# Raster + vector images only. No SVG: it is an XML document that can carry
# script, and these files are served from the site's own origin.
ALLOWED_IMAGE_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/avif": ".avif",
}
