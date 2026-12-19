"""Projet Résurgence — official website (projet-resurgence.fr).

The site itself is still plain static HTML/CSS/JS; this app serves those files
with the exact cache headers the old nginx image applied, and adds the two
things a static file server cannot do:

  * WebAuth SSO login (same flow as play.), so the header shows
    who you are across every subdomain, and
  * the game-calendar API used by /calendrier — public reads for everyone,
    plus the admin writes that let a pure administrator edit the game calendar
    without going through the VPN-only admin panel.
"""

import json
import os
from urllib.parse import unquote, urlencode, urlsplit, urlunsplit

import requests
from flask import (
    Flask,
    Response,
    abort,
    jsonify,
    redirect,
    render_template,
    request,
    send_from_directory,
)

from settings import (
    BASE_DIR,
    DASHBOARD_PUBLIC_URL,
    MAP_PUBLIC_URL,
    PR_API_PUBLIC_URL,
    PR_API_URL,
    PUBLIC_URL,
    SECRET_KEY,
    SSO_COOKIE_NAME,
    WEBAUTH_PUBLIC_URL,
    WEBAUTH_URL,
)
from auth_guard import (
    generate_jwt_token,
    require_admin,
    require_auth,
    verify_jwt_token,
)
from content_api import content_bp, render_space
from loyalty_api import loyalty_bp
from rp_archive_api import rp_archive_bp
from link_preview import link_preview_bp
from pr_api_service_auth import service_auth_headers

app = Flask(__name__, static_folder=None)
app.config["SECRET_KEY"] = SECRET_KEY
app.register_blueprint(content_bp)
app.register_blueprint(loyalty_bp)
app.register_blueprint(rp_archive_bp)
app.register_blueprint(link_preview_bp)
from applications import applications_bp  # noqa: E402
from onboarding import onboarding_bp  # noqa: E402

app.register_blueprint(applications_bp)
app.register_blueprint(onboarding_bp)

ENGAGEMENT_ENVIRONMENT = os.getenv("RESURGENCE_WEB_ENGAGEMENT_ENVIRONMENT", "")
ENGAGEMENT_SITE = "vitrine"

# Source files that live in the repo but must never be served over HTTP.
_PRIVATE_FILES = {
    "app.py",
    "settings.py",
    "auth_guard.py",
    "content_api.py",
    "content_markdown.py",
    "loyalty_api.py",
    "rp_archive_api.py",
    "onboarding.py",
    "link_preview.py",
    "bot_commands.py",
    "pr_api_service_auth.py",
    "requirements.txt",
    "Dockerfile",
    "CLAUDE.md",
    "README.md",
    "LICENSE",
    "verify-seo.sh",
    "analytics-report.txt",
    # Banc de test interne — une page en anglais, intitulée « Comprehensive
    # Website Testing Suite », qui répondait 200 à qui devinait l'URL. Elle ne
    # fait aucun appel réseau, donc rien ne fuitait ; mais un outil interne
    # n'est pas une page du site, et cette liste existe pour ça.
    "test-website.html",
}
_PRIVATE_DIRS = (
    "scripts/",
    "rules/",
    "templates/",
    "uploads/",
    "test-scripts/",
    "test-results/",
    "__pycache__/",
    "docs/",
)


# ── HTTP helpers ────────────────────────────────────────────────────────────


def api_get(endpoint: str, **kwargs) -> requests.Response:
    return requests.get(f"{PR_API_URL}{endpoint}", timeout=10, **kwargs)


def api_put(endpoint: str, json_data: dict = None, **kwargs) -> requests.Response:
    return requests.put(f"{PR_API_URL}{endpoint}", json=json_data, timeout=10, **kwargs)


def api_post(endpoint: str, json_data: dict = None, **kwargs) -> requests.Response:
    return requests.post(f"{PR_API_URL}{endpoint}", json=json_data, timeout=15, **kwargs)


def webauth_post(endpoint: str, json_data: dict = None, **kwargs) -> requests.Response:
    return requests.post(
        f"{WEBAUTH_URL}{endpoint}", json=json_data, timeout=10, **kwargs
    )


# ── Auth ────────────────────────────────────────────────────────────────────


def _build_user_payload(account: dict) -> dict:
    return {
        # Clé de relecture de l'autorité actuelle (`require_admin`).
        "account_id": account.get("account_id"),
        "discord_id": account.get("discord_id"),
        "username": account.get("discord_username") or account.get("username"),
        "guild_username": account.get("guild_nickname")
        or account.get("discord_username")
        or account.get("username"),
        "country_id": account.get("country_id"),
        "country_name": account.get("country_name"),
        "is_admin": bool(account.get("is_admin")),
        "is_staff": bool(account.get("is_staff")),
    }


def _resolve_sso_account(token: str | None):
    if not token:
        return None
    try:
        resp = webauth_post("/api/sso/session", json_data={"token": token})
        if resp.status_code != 200:
            return None
        data = resp.json()
        if not data.get("success"):
            return None
        return data.get("account")
    except Exception:
        return None


def _site_return_path(value):
    if not value:
        return "/"
    decoded = unquote(value)
    if (
        not decoded.startswith("/")
        or decoded.startswith("//")
        or not value.startswith("/")
        or "\\" in decoded
        or any(ord(char) < 32 or ord(char) == 127 for char in decoded)
    ):
        return "/"
    return value


def _login_url():
    next_path = _site_return_path(request.args.get("next"))
    callback_url = f"{PUBLIC_URL}/callback?{urlencode({'return_to': next_path})}"
    return f"{WEBAUTH_PUBLIC_URL}/login?{urlencode({'return_to': callback_url})}"


@app.route("/connexion")
def login():
    return redirect(_login_url())


@app.route("/api/auth/discord/url")
def get_auth_url():
    """Compatibility endpoint for cached site clients."""
    return jsonify({"url": _login_url()})


@app.route("/callback")
def auth_callback():
    sso_token = request.cookies.get(SSO_COOKIE_NAME) or request.args.get("sso_token")
    account = _resolve_sso_account(sso_token)
    return_to = urlsplit(_site_return_path(request.args.get("return_to")))
    result = (
        {"token": generate_jwt_token(_build_user_payload(account))}
        if account else {"error": "sso_session_missing"}
    )
    query = "&".join(filter(None, (return_to.query, urlencode(result))))
    response = redirect(urlunsplit(return_to._replace(query=query)))
    if account and request.args.get("sso_token") and not request.cookies.get(SSO_COOKIE_NAME):
        response.set_cookie(
            SSO_COOKIE_NAME, sso_token, httponly=True, samesite="Lax", path="/"
        )
    return response


@app.route("/api/auth/sso/bootstrap", methods=["POST"])
def sso_bootstrap():
    """Pick up an SSO session established on another subdomain, cookie-only."""
    account = _resolve_sso_account(request.cookies.get(SSO_COOKIE_NAME))
    if not account:
        return jsonify({"success": False, "valid": False, "error": "No SSO session"}), 401
    payload = _build_user_payload(account)
    token = generate_jwt_token(payload)
    return jsonify({"success": True, "valid": True, "token": token, "user": payload})


@app.route("/api/auth/verify", methods=["POST"])
def verify_token():
    data = request.get_json(silent=True) or {}
    token = data.get("token")
    if not token:
        return jsonify({"valid": False}), 400
    payload = verify_jwt_token(token)
    if not payload:
        return jsonify({"valid": False}), 401
    return jsonify({"valid": True, "user": payload})


@app.route("/api/auth/logout")
def auth_logout():
    logout_url = (
        f"{WEBAUTH_PUBLIC_URL}/sso/logout?{urlencode({'return_to': PUBLIC_URL + '/'})}"
    )
    response = redirect(logout_url)
    response.delete_cookie(SSO_COOKIE_NAME, path="/")
    return response


@app.route("/api/me/header")
@require_auth
def get_my_header_data():
    """Flag for the shared site header, only if the user belongs to a country."""
    country_id = request.user.get("country_id")
    if not country_id:
        return jsonify({"success": True, "flag_url": None})
    flag_url = None
    try:
        resp = api_get(f"/countries/{country_id}")
        if resp.status_code == 200:
            data = resp.json()
            data = data.get("data", data) if isinstance(data, dict) else {}
            flag_url = data.get("country_flag_image_url")
    except Exception:
        pass
    return jsonify({"success": True, "flag_url": flag_url})


# ── Game calendar: public reads ─────────────────────────────────────────────


@app.route("/api/calendar")
def calendar_dates():
    """All game dates + the playdays-per-month config the calendar renders from."""
    try:
        resp = api_get("/game/dates")
        if resp.status_code == 200:
            data = resp.json()
            if data.get("success"):
                return jsonify({"success": True, "data": data.get("data", {})})
        return jsonify({"success": False, "error": "Failed to fetch calendar"}), 502
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/pause-schedule")
def pause_schedule():
    """Pause status + planned resume date (public on the PR_API side)."""
    try:
        resp = api_get("/game/pause/schedule")
        if resp.status_code == 200:
            data = resp.json()
            if data.get("success"):
                return jsonify({"success": True, "data": data.get("data", {})})
        return jsonify({"success": False, "error": "Failed to fetch pause schedule"}), 502
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/game-date")
def game_date():
    """Current game date (year, month, playday, max_playdays)."""
    try:
        resp = api_get("/game/date")
        if resp.status_code == 200:
            data = resp.json()
            if data.get("success"):
                return jsonify({"success": True, "data": data.get("data", {})})
        return jsonify({"success": False, "error": "Failed to fetch game date"}), 502
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/playdays-per-month")
def playdays_per_month():
    try:
        resp = api_get("/game/playdays-per-month")
        if resp.status_code == 200:
            data = resp.json()
            if data.get("success"):
                return jsonify({"success": True, "data": data.get("data", {})})
        return jsonify({"success": False, "error": "Failed to fetch playdays"}), 502
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


# ── Game calendar: administrator writes ─────────────────────────────────────


@app.route("/api/admin/pause-schedule", methods=["PUT"])
@require_admin
def set_pause_schedule():
    """Set or clear the announced resume date."""
    data = request.get_json(silent=True) or {}
    if "planned_resume_date" not in data:
        return (
            jsonify({"success": False, "error": "planned_resume_date is required"}),
            400,
        )
    try:
        resp = api_put(
            "/game/pause/schedule",
            json_data={"planned_resume_date": data.get("planned_resume_date")},
            headers=service_auth_headers(),
        )
        payload = resp.json()
        if resp.status_code == 200 and payload.get("success"):
            return jsonify({"success": True, "data": payload.get("data", {})})
        return (
            jsonify(
                {"success": False, "error": payload.get("error", "Failed to update")}
            ),
            resp.status_code,
        )
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/admin/pause", methods=["POST"])
@require_admin
def toggle_pause():
    """Flip the RP pause flag."""
    try:
        resp = api_post("/game/pause", headers=service_auth_headers())
        payload = resp.json()
        if resp.status_code == 200 and payload.get("success"):
            return jsonify({"success": True, "data": payload.get("data", {})})
        return (
            jsonify(
                {"success": False, "error": payload.get("error", "Failed to toggle")}
            ),
            resp.status_code,
        )
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/admin/playdays-per-month", methods=["PUT"])
@require_admin
def update_playdays_per_month():
    """Rewrite the per-month playday quotas. Body: {"1": 30, "2": 28, ...}."""
    data = request.get_json(silent=True) or {}
    if not data:
        return jsonify({"success": False, "error": "Missing data"}), 400
    cleaned = {}
    for month, playdays in data.items():
        try:
            month_i, playdays_i = int(month), int(playdays)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": f"Invalid entry: {month}"}), 400
        if not 1 <= month_i <= 12 or playdays_i < 0:
            return jsonify({"success": False, "error": f"Invalid entry: {month}"}), 400
        cleaned[str(month_i)] = playdays_i
    try:
        resp = api_put(
            "/game/playdays-per-month",
            json_data=cleaned,
            headers=service_auth_headers(),
        )
        payload = resp.json()
        if resp.status_code == 200 and payload.get("success"):
            return jsonify({"success": True, "data": cleaned})
        return (
            jsonify(
                {"success": False, "error": payload.get("error", "Failed to update")}
            ),
            resp.status_code,
        )
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


@app.route("/api/admin/game-date/advance", methods=["POST"])
@require_admin
def force_advance_game_date():
    """Force the playday forward by one, ignoring the pause + duplicate checks."""
    try:
        # Les cycles mensuels — centrales, production, développement — partent
        # de PR_API, dans la même requête que l'avancement. Rien à demander
        # ici : c'était justement le défaut. Ce chemin ne les lançait pas, et
        # 176 technologies en développement n'avançaient pas quand un
        # administrateur passait par ce calendrier.
        resp = api_post(
            "/game/date/force-advance",
            json_data={"skip_checks": True},
            headers=service_auth_headers(),
        )
        payload = resp.json()
        if resp.status_code == 200 and payload.get("success"):
            return jsonify({"success": True, "data": payload.get("data", {})})
        return (
            jsonify(
                {"success": False, "error": payload.get("error", "Failed to advance")}
            ),
            resp.status_code,
        )
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500


# ── Static site ─────────────────────────────────────────────────────────────


def _is_private(rel_path: str) -> bool:
    # Every Python source and every Markdown note, not only the ones listed:
    # applications.py, legal_identity.py and data_retention.py were added after
    # the list and were served as text/x-python until 2026-12-05, and so were
    # AGENTS.md and docs/agent-reference.md. The site publishes no Markdown:
    # editorial content lives in PR_API and is rendered by content_markdown.py.
    return (rel_path in _PRIVATE_FILES
            or rel_path.startswith(_PRIVATE_DIRS)
            or rel_path.lower().endswith((".py", ".pyc", ".md")))


def _send(rel_path: str):
    return send_from_directory(BASE_DIR, rel_path)


@app.route("/env.js")
def env_js():
    """Runtime origins for the browser, as ``window.PR_ENV``.

    Most of this site is static HTML served straight off disk, so there is no
    template pass in which to interpolate an origin. Serving them from a tiny
    script instead keeps the pages environment-agnostic: the same index.html
    talks to api.projet-resurgence.fr in production and api.pr.localhost on a
    local stack, with nothing to edit in between.

    Deliberately uncached — it is a few hundred bytes and getting a stale origin
    after a domain change is far more expensive than re-fetching it.
    """
    payload = json.dumps(
        {
            "apiUrl": PR_API_PUBLIC_URL,
            "authUrl": WEBAUTH_PUBLIC_URL,
            "siteUrl": PUBLIC_URL,
            "mapUrl": MAP_PUBLIC_URL,
            # The game dashboard's origin, so a link to it (Advent shop unlock)
            # stays in this environment: preproduction never sends to production.
            "dashboardUrl": DASHBOARD_PUBLIC_URL,
            "engagement": (
                {"environment": ENGAGEMENT_ENVIRONMENT, "site": ENGAGEMENT_SITE}
                if ENGAGEMENT_ENVIRONMENT in {"development", "preprod", "production"}
                else None
            ),
        },
        separators=(",", ":"),
    )
    response = Response(
        f"window.PR_ENV=Object.freeze({payload});\n",
        mimetype="application/javascript",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/runtime/engagement/<environment>/<site>/<operation>", methods=["GET", "POST"])
def engagement_runtime(environment, site, operation):
    """Expose the site's CMP runtime only. DevHub administration stays private."""
    methods = {"config": "GET", "decisions": "POST", "withdraw": "POST"}
    if (
        environment not in {"development", "preprod", "production"}
        or environment != ENGAGEMENT_ENVIRONMENT
        or site != ENGAGEMENT_SITE
        or request.method != methods.get(operation)
    ):
        abort(404)
    headers = {"Accept": "application/json"}
    body = None
    if request.method == "POST":
        if request.headers.get("Origin") != PUBLIC_URL:
            abort(403)
        if not request.is_json or not request.content_length or request.content_length >= 16_384:
            abort(400)
        body = request.get_data()
        headers.update({"Origin": PUBLIC_URL, "Content-Type": request.mimetype})
    try:
        upstream = requests.request(
            request.method,
            f"http://devhub:5011/runtime/engagement/{environment}/{site}/{operation}",
            headers=headers,
            data=body,
            timeout=3,
            allow_redirects=False,
        )
    except requests.RequestException:
        upstream = None
    if upstream is None or upstream.headers.get("Content-Type", "").split(";")[0] != "application/json":
        return jsonify(error="Préférences de confidentialité indisponibles"), 503
    return Response(
        upstream.content, status=upstream.status_code, mimetype="application/json",
        headers={"Referrer-Policy": "no-referrer"},
    )


@app.route("/health")
def health():
    return jsonify({"status": "ok", "service": "resurgence-web"})


@app.route("/")
def home():
    return _send("index.html")


# ── Editorial pages (server-rendered from PR_API) ───────────────────────────
#
# These three are the only pages that are NOT static files. Their content is
# administrator-editable, and rendering it server-side is what keeps the whole
# règlement visible to crawlers and to readers without JavaScript — the same
# reason the old regles.html pasted its rules in as static HTML.

_EDITORIAL_PAGES = {
    "regles": {
        "space": "rules",
        "template": "regles.html",
        "og_image": "/images/banners/regles.png",
        "nav_page": "rules",
        "title": "Règles & Règlement",
        "eyebrow": "Règlement du serveur",
        "lede": "Comment écrire votre nation, ce qui est crédible dans cet univers, "
        "et ce qui vous fera refuser une action par le staff.",
        "meta_title": "Règles et Règlement - Projet Résurgence | Serveur RP Géopolitique Francophone",
        "meta_description": "Règlement complet de Projet Résurgence : HRP, roleplay, "
        "économie, technologie, militaire et territorial. Toutes les règles, "
        "classées par catégorie.",
    },
    "univers": {
        "space": "context",
        "template": "univers.html",
        "og_image": "/images/banners/univers.png",
        "nav_page": "universe",
        "title": "L'Univers",
        "eyebrow": "Contexte RP · An 2303",
        "lede": "Tout s'est effondré, la nature a repris ce qu'elle pouvait, et ceux "
        "qui restent rebâtissent des États sur les ruines des anciens.",
        "meta_title": "Univers et Contexte RP - Projet Résurgence",
        "meta_description": "Le monde de 2303 : le contexte post-apocalyptique de "
        "Projet Résurgence, ses chroniques et ses puissances.",
    },
    "forum-rp": {
        "space": "forum_rp",
        "template": "forum-rp.html",
        "og_image": "/images/banners/forum-rp.png",
        "nav_page": "forum-rp",
        "title": "Forum RP",
        "eyebrow": "Informations de jeu",
        "lede": "Les fiches d'information du forum : quotients, rôles, procédures — "
        "tout ce que les salons Discord expliquaient, rassemblé et consultable.",
        "meta_title": "Forum RP - Projet Résurgence",
        "meta_description": "Les fiches d'information du forum RP de Projet "
        "Résurgence : quotient politique, rôles caractéristiques, procédures de jeu.",
    },
}


def _render_editorial(slug: str):
    page = _EDITORIAL_PAGES[slug]
    content = render_space(page["space"])
    return render_template(
        page["template"],
        page=page,
        slug=slug,
        space=page["space"],
        content=content,
        categories=content.get("categories", []),
        unavailable=content.get("unavailable", False),
        public_url=PUBLIC_URL,
    )


@app.route("/regles")
@app.route("/regles.html")
def page_regles():
    return _render_editorial("regles")


@app.route("/univers")
@app.route("/univers.html")
def page_univers():
    return _render_editorial("univers")


@app.route("/forum-rp")
@app.route("/forum-rp.html")
def page_forum_rp():
    return _render_editorial("forum-rp")


# ── Pages légales ───────────────────────────────────────────────────────────
#
# Elles ne passent PAS par `_render_editorial` : ce dernier sert le contenu que
# le staff modifie depuis le site (règlement, univers, forum RP), stocké dans
# PR_API. Une mention légale n'est pas du contenu éditorial — son historique
# doit être traçable, et une page qui dépend d'un service distant peut se
# retrouver vide le jour où ce service tombe. Or l'absence de mentions légales
# est la seule de ces obligations qui soit directement sanctionnée.
#
# Elles sont donc rendues depuis le dépôt, côté serveur, sans appel réseau.

LEGAL_UPDATED = "7 septembre 2026"
#: La politique de confidentialité a sa propre date : y ajouter une section ne
#: met pas à jour les CGU ni les mentions légales.
PRIVACY_UPDATED = "11 décembre 2026"

# `_vitrine_base.html` construit le <title>, les balises Open Graph, la
# canonique et le JSON-LD à partir de `page` et `slug`. Les pages éditoriales
# les reçoivent de PR_API ; celles-ci les déclarent ici, une fois.
_LEGAL_PAGES = {
    "mentions-legales": {
        "meta_title": "Mentions légales — Projet Résurgence",
        "meta_description": (
            "Éditeur, hébergeur et contacts du site Projet Résurgence, "
            "serveur de jeu de rôle géopolitique francophone."
        ),
        "nav_page": "",
    },
    "confidentialite": {
        "meta_title": "Politique de confidentialité — Projet Résurgence",
        "meta_description": (
            "Quelles données Projet Résurgence conserve, pendant combien de "
            "temps, pourquoi, et comment en demander la suppression."
        ),
        "nav_page": "",
    },
    "cgu": {
        "meta_title": "Conditions générales d'utilisation — Projet Résurgence",
        "meta_description": (
            "Les règles d'accès au site et au serveur Projet Résurgence : "
            "compte, contenus publiés, sanctions, responsabilités."
        ),
        "nav_page": "",
    },
}


@app.route("/mentions-legales")
def page_mentions_legales():
    from legal_identity import HOST, publisher

    return render_template(
        "mentions-legales.html",
        page=_LEGAL_PAGES["mentions-legales"],
        slug="mentions-legales",
        legal_title="Mentions légales",
        legal_updated=LEGAL_UPDATED,
        publisher=publisher(),
        host=HOST,
        public_url=PUBLIC_URL,
    )


@app.route("/confidentialite")
def page_confidentialite():
    from data_retention import rows
    from legal_identity import PROCESSORS

    return render_template(
        "confidentialite.html",
        page=_LEGAL_PAGES["confidentialite"],
        slug="confidentialite",
        legal_title="Politique de confidentialité",
        legal_updated=PRIVACY_UPDATED,
        retentions=rows(),
        processors=PROCESSORS,
        public_url=PUBLIC_URL,
    )


@app.route("/cgu")
def page_cgu():
    return render_template(
        "cgu.html",
        page=_LEGAL_PAGES["cgu"],
        slug="cgu",
        legal_title="Conditions générales d'utilisation",
        legal_updated=LEGAL_UPDATED,
        public_url=PUBLIC_URL,
    )


# Ces pages n'existent pas sur le disque : le passage `.html` -> canonique du
# gestionnaire attrape-tout ne les voit donc pas, et `/cgu.html` tomberait en
# 404. Le lien a pourtant toutes les chances d'être écrit comme ça quelque part.
@app.route("/mentions-legales.html")
@app.route("/confidentialite.html")
@app.route("/cgu.html")
def legal_html_redirect():
    return redirect(request.path[: -len(".html")], code=301)


# Les pages sans extension sont la forme canonique du site. `/guide.html`
# servait le même document avec un 200, ce qui donnait deux URL indexables pour
# une page — et les trois signaux se contredisaient : `guide.html` déclarait sa
# canonique à `/guide`, le sitemap soumettait `/guide.html`, et la navigation
# interne pointait `guide.html` sur chaque page du site. Une canonique que tous
# les liens contredisent ne vaut pas grand-chose.
#
# La redirection permanente rend la canonique auto-portante : il n'existe plus
# qu'une seule URL servie. Les liens `.html` déjà postés sur Discord continuent
# de fonctionner — c'est justement ce que fait un 301.
#
# `404.html` est exclu : il est rendu par le gestionnaire d'erreur avec son
# propre code, pas atteint par une requête.
_NO_PRETTY_REDIRECT = {"404.html"}


def _pretty_target(filename: str):
    """L'URL canonique d'un chemin `.html`, ou None s'il n'y en a pas."""
    if not filename.endswith(".html") or filename in _NO_PRETTY_REDIRECT:
        return None
    if filename == "index.html":
        return "/"
    return "/" + filename[: -len(".html")]


@app.route("/<path:filename>")
def site_file(filename):
    if _is_private(filename):
        return not_found(None)
    candidate = (BASE_DIR / filename).resolve()
    try:
        normalised = candidate.relative_to(BASE_DIR).as_posix()
    except ValueError:
        return not_found(None)
    # The list holds normalised paths; the URL does not have to be one.
    # `/./CLAUDE.md` or `/rules/./x.md` reach this handler verbatim through
    # gunicorn and used to slip past the comparison above.
    if _is_private(normalised):
        return not_found(None)

    target = _pretty_target(filename)
    if target and candidate.is_file():
        query = request.query_string.decode()
        return redirect(f"{target}?{query}" if query else target, code=301)

    if candidate.is_file():
        return _send(filename)
    # Pretty URLs: /calendrier -> calendrier.html
    if "." not in os.path.basename(filename) and (
        BASE_DIR / f"{filename}.html"
    ).is_file():
        return _send(f"{filename}.html")
    return not_found(None)


@app.errorhandler(404)
def not_found(_e):
    return _send("404.html"), 404


@app.after_request
def cache_headers(response):
    """Mirror the cache policy the previous nginx image baked in."""
    path = request.path
    last_segment = path.rsplit("/", 1)[-1]
    has_extension = "." in last_segment
    if response.status_code >= 400:
        # Never let a 404 for a missing asset be cached for a year.
        response.headers["Cache-Control"] = "no-store"
    elif path == "/sw.js" or path.endswith(".html") or path == "/" or not has_extension:
        # Extensionless paths are dynamic pages (index, and the server-rendered
        # /regles, /univers, /forum-rp) — same document-caching policy as
        # *.html, not the "no header at all" default they used to fall through
        # to. A path with no dot is never a static asset in this app.
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
    elif path.startswith("/components/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    elif path in ("/api/link-preview/image", "/api/link-preview/icon"):
        # An immutable third-party banner or favicon, already proxied and
        # validated. These are the only things under /api/ that are static
        # assets, and re-fetching them on every hover would be silly.
        response.headers["Cache-Control"] = "public, max-age=21600"
    elif path.startswith("/api/") or path in {"/callback", "/env.js"}:
        response.headers["Cache-Control"] = "no-store"
    elif last_segment.rsplit(".", 1)[-1] in (
        "js", "css", "png", "jpg", "jpeg", "gif", "ico", "svg",
        "woff", "woff2", "ttf", "eot", "webp", "avif", "otf",
    ):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=False)
