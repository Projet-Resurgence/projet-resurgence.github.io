"""Archive RP : la page /archives-rp et son relais vers PR_API.

Un joueur y dépose lui-même le texte d'une action RP (avec son bilan) ou
d'un traité RP qu'il a écrit. Rien
n'est lu sur Discord : la référence d'un message, quand il en donne une, est
rangée comme une chaîne et jamais suivie.

**Le site relaie, il ne décide rien.** Le compte est celui du jeton du site
(`account_id`) — jamais un champ du corps ni de l'URL. PR_API ne connaît le
joueur que par `X-RP-Archive-Account-Id`, qu'il n'accepte que d'un service
titulaire de `rp_archive.player.relay` (règle 1b). Le titre « staff », qui
seul autorise à déposer un bilan qu'on n'a pas écrit, est lu sur le compte
que WebAuth vient de reconstruire (`request.current_account`), pas sur le
jeton ni dans la requête.

**Un seul moteur markdown** (règle 6b) : la prévisualisation est rendue ici
par `content_markdown.render`. Le navigateur n'interprète aucun markdown.
"""

import re

import requests
from flask import Blueprint, Response, jsonify, render_template, request

from auth_guard import require_auth
from content_markdown import render as render_markdown
from pr_api_service_auth import invalidate_service_token, service_auth_headers
from settings import PR_API_URL, PUBLIC_URL

rp_archive_bp = Blueprint("rp_archive", __name__)

#: Un identifiant public de contribution. Vérifié AVANT d'entrer dans une URL
#: de PR_API : `requests` résout `..`, et ce segment vient du navigateur.
# \Z et non $ : « $ » laisse passer un saut de ligne final dans le chemin relayé.
_ENTRY_ID = re.compile(r"[A-Za-z0-9_-]{8,32}\Z")
MAX_BODY = 60_000
BATCH_MAX_ITEMS = 25
RELAY_CLIENT_TAG = "resurgence-web"


def _account_id():
    raw = str((getattr(request, "user", None) or {}).get("account_id") or "")
    return int(raw) if raw.isdigit() and int(raw) > 0 else None


def _is_staff() -> bool:
    """Titre actuel, relu auprès de WebAuth par `require_auth` sur une écriture."""
    account = getattr(request, "current_account", None) or {}
    return bool(account.get("is_staff") or account.get("is_admin"))


def _display_name() -> str:
    user = getattr(request, "user", None) or {}
    return str(user.get("guild_username") or user.get("username") or "")[:128]


def _relay_call(method, endpoint, account_id, **kwargs):
    for attempt in (0, 1):
        headers = {**service_auth_headers(), "X-RP-Archive-Account-Id": str(account_id),
                   "X-RP-Archive-Actor": RELAY_CLIENT_TAG}
        if method != "GET":
            headers["X-RP-Archive-Staff"] = "1" if _is_staff() else "0"
            # En-tête HTTP : latin-1 seulement. Le nom est une commodité d'affichage.
            headers["X-RP-Archive-Account-Name"] = _display_name().encode("ascii", "ignore").decode()
        resp = requests.request(method, f"{PR_API_URL}{endpoint}", headers=headers, timeout=15, **kwargs)
        if resp.status_code in (401, 403) and attempt == 0 and _is_relay_refusal(resp):
            invalidate_service_token()
            continue
        return resp
    return resp


def _is_relay_refusal(resp) -> bool:
    try:
        body = resp.json()
    except ValueError:
        return True
    return not body.get("code")


def _no_store(payload, status):
    response = jsonify(payload)
    response.status_code = status
    response.headers["Cache-Control"] = "no-store, private"
    return response


def _relay(method, endpoint, **kwargs):
    account_id = _account_id()
    if not account_id:
        return _no_store({"success": False, "code": "account_required", "error": "Reconnectez-vous."}, 401)
    try:
        resp = _relay_call(method, endpoint, account_id, **kwargs)
        payload = resp.json()
    except (requests.RequestException, ValueError):
        return _no_store({"success": False, "error": "Service momentanément indisponible."}, 502)
    return _no_store(payload, resp.status_code)


def _json_body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else None


def _bad_id():
    return _no_store({"success": False, "code": "not_found", "error": "Contribution introuvable."}, 404)


def _countries() -> list[dict]:
    """Noms des pays actuels, pour l'aide à la saisie. Ne lève jamais : sans
    liste, le champ reste une saisie libre, ce qu'il est de toute façon."""
    try:
        resp = requests.get(f"{PR_API_URL}/countries", params={"limit": 500}, timeout=6)
        rows = resp.json().get("countries") if resp.status_code == 200 else None
    except (requests.RequestException, ValueError, AttributeError):
        rows = None
    out = []
    for row in rows or []:
        if isinstance(row, dict) and row.get("name") and isinstance(row.get("country_id"), int):
            out.append({"id": row["country_id"], "name": str(row["name"])})
    return sorted(out, key=lambda c: c["name"].casefold())


# ── Page ─────────────────────────────────────────────────────────────────────

@rp_archive_bp.route("/archives-rp")
@rp_archive_bp.route("/archives-rp/")
def page_rp_archive():
    page = {
        "meta_title": "Archives RP — déposer une action ou un traité · Projet Résurgence",
        "meta_description": "Déposez vous-même le texte d'une action ou d'un traité RP que vous avez écrit, "
                            "pour qu'elle reste dans la mémoire de Résurgence.",
        "nav_page": "",
        "noindex": True,
    }
    response = Response(render_template("archives-rp.html", page=page, slug="archives-rp",
                                        countries=_countries(), public_url=PUBLIC_URL, max_body=MAX_BODY,
                                        batch_max=BATCH_MAX_ITEMS))
    response.headers["Cache-Control"] = "no-store"
    return response


# ── Relais ───────────────────────────────────────────────────────────────────

@rp_archive_bp.route("/api/rp-archive/entries", methods=["GET"])
@require_auth
def api_entries():
    return _relay("GET", "/rp-archive/me/entries")


@rp_archive_bp.route("/api/rp-archive/entries", methods=["POST"])
@require_auth
def api_create_entry():
    body = _json_body()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    return _relay("POST", "/rp-archive/me/entries", json=body)


@rp_archive_bp.route("/api/rp-archive/entries/<entry_id>", methods=["GET"])
@require_auth
def api_entry(entry_id):
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    return _relay("GET", f"/rp-archive/me/entries/{entry_id}")


@rp_archive_bp.route("/api/rp-archive/entries/<entry_id>", methods=["PUT"])
@require_auth
def api_update_entry(entry_id):
    body = _json_body()
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    return _relay("PUT", f"/rp-archive/me/entries/{entry_id}", json=body)


@rp_archive_bp.route("/api/rp-archive/entries/<entry_id>/history", methods=["GET"])
@require_auth
def api_entry_history(entry_id):
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    return _relay("GET", f"/rp-archive/me/entries/{entry_id}/history")


@rp_archive_bp.route("/api/rp-archive/entries/<entry_id>/submit", methods=["POST"])
@require_auth
def api_submit_entry(entry_id):
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    return _relay("POST", f"/rp-archive/me/entries/{entry_id}/submit")


@rp_archive_bp.route("/api/rp-archive/entries/<entry_id>/withdraw", methods=["POST"])
@require_auth
def api_withdraw_entry(entry_id):
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    erase = bool((_json_body() or {}).get("erase") is True)
    return _relay("POST", f"/rp-archive/me/entries/{entry_id}/withdraw", json={"erase": erase})


@rp_archive_bp.route("/api/rp-archive/reports/<entry_id>", methods=["POST"])
@require_auth
def api_report_entry(entry_id):
    body = _json_body()
    if not _ENTRY_ID.match(entry_id):
        return _bad_id()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    return _relay("POST", f"/rp-archive/me/reports/{entry_id}",
                  json={"kind": body.get("kind"), "body": body.get("body")})


@rp_archive_bp.route("/api/rp-archive/preview", methods=["POST"])
@require_auth
def api_preview():
    """Le rendu, par LE moteur du site, et les doublons connus de l'archive.

    Rien n'est enregistré. Le texte ne quitte le site que pour PR_API, qui en
    calcule l'empreinte.
    """
    body = _json_body() or {}
    action = body.get("action_text")
    bilan = body.get("bilan_text") or ""
    if not isinstance(action, str) or not isinstance(bilan, str) \
            or len(action) > MAX_BODY or len(bilan) > MAX_BODY:
        return _no_store({"success": False, "error": "Texte attendu, 60 000 caractères au plus."}, 400)
    account_id = _account_id()
    if not account_id:
        return _no_store({"success": False, "code": "account_required", "error": "Reconnectez-vous."}, 401)
    entry_id = body.get("id")
    check = {"action_text": action}
    if isinstance(entry_id, str) and _ENTRY_ID.match(entry_id):
        check["id"] = entry_id
    duplicates, checked = {"own": [], "others": []}, False
    try:
        resp = _relay_call("POST", "/rp-archive/me/duplicates", account_id, json=check)
        if resp.status_code == 200:
            duplicates, checked = resp.json()["data"]["duplicates"], True
    except (requests.RequestException, ValueError, KeyError, TypeError):
        pass
    return _no_store({"success": True, "data": {
        "action_html": render_markdown(action),
        "bilan_html": render_markdown(bilan) if bilan.strip() else "",
        "duplicates": duplicates,
        # Faux : l'archive n'a pas répondu, l'absence de doublon n'est PAS établie.
        "duplicates_checked": checked,
    }}, 200)


# ── Import par lots ──────────────────────────────────────────────────────────

def _batch_items(body):
    items = (body or {}).get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= BATCH_MAX_ITEMS \
            or any(not isinstance(item, dict) for item in items):
        return None
    return items


@rp_archive_bp.route("/api/rp-archive/batch/preview", methods=["POST"])
@require_auth
def api_batch_preview():
    """Chaque action du lot, rendue par le moteur du site, avec ses doublons
    (dans l'archive et à l'intérieur du lot). Rien n'est enregistré."""
    items = _batch_items(_json_body())
    texts = [item.get("action_text") for item in items or []]
    if items is None or any(not isinstance(t, str) or len(t) > MAX_BODY for t in texts):
        return _no_store({"success": False,
                          "error": f"Un lot contient de 1 à {BATCH_MAX_ITEMS} actions, chacune un texte."}, 400)
    account_id = _account_id()
    if not account_id:
        return _no_store({"success": False, "code": "account_required", "error": "Reconnectez-vous."}, 401)
    found, checked = None, False
    try:
        resp = _relay_call("POST", "/rp-archive/me/duplicates", account_id, json={"texts": texts})
        if resp.status_code == 200:
            found = resp.json()["data"]["items"]
            checked = isinstance(found, list) and len(found) == len(texts)
    except (requests.RequestException, ValueError, KeyError, TypeError):
        pass
    empty = {"own": [], "others": [], "same_as": None, "too_short": False}
    return _no_store({"success": True, "data": {
        "items": [{"action_html": render_markdown(text), "duplicates": found[i] if checked else empty}
                  for i, text in enumerate(texts)],
        "duplicates_checked": checked,
    }}, 200)


@rp_archive_bp.route("/api/rp-archive/batch", methods=["POST"])
@require_auth
def api_batch():
    body = _json_body()
    items = _batch_items(body)
    if items is None:
        return _no_store({"success": False,
                          "error": f"Un lot contient de 1 à {BATCH_MAX_ITEMS} actions."}, 400)
    return _relay("POST", "/rp-archive/me/batch", json={"items": items, "submit": body.get("submit") is True})


# ── Registre des autorisations, demandes en attente ──────────────────────────

@rp_archive_bp.route("/api/rp-archive/consent", methods=["GET"])
@require_auth
def api_consent():
    return _relay("GET", "/rp-archive/me/consent")


@rp_archive_bp.route("/api/rp-archive/consent", methods=["POST"])
@require_auth
def api_answer_consent():
    body = _json_body()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    return _relay("POST", "/rp-archive/me/consent",
                  json={"subject": body.get("subject"), "scope": body.get("scope"),
                        "purposes": body.get("purposes")})


@rp_archive_bp.route("/api/rp-archive/decisions", methods=["POST"])
@require_auth
def api_decision():
    """Décision individuelle d'un auteur sur UNE contribution. Elle prévaut sur
    sa réponse générale quand elle restreint."""
    body = _json_body()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    ref = body.get("ref")
    if not isinstance(ref, str) or not _ENTRY_ID.match(ref):
        return _bad_id()
    return _relay("POST", "/rp-archive/me/decisions", json={"ref": ref, "purposes": body.get("purposes")})


@rp_archive_bp.route("/api/rp-archive/quarantine/erase", methods=["POST"])
@require_auth
def api_erase_refused():
    """L'auteur d'un refus demande l'effacement immédiat des textes qu'il a
    fait mettre en quarantaine. Aucun champ du navigateur n'est transmis."""
    return _relay("POST", "/rp-archive/me/quarantine/erase")


@rp_archive_bp.route("/api/rp-archive/dates", methods=["POST"])
@require_auth
def api_confirm_date():
    """Un auteur confirme la date à laquelle IL a rédigé une partie : elle vaut
    pour son propre accord (décision du 19/12/2026, I2). Seuls `ref`, `part`
    et `written_on` partent, et `ref` est vérifié."""
    body = _json_body()
    if body is None:
        return _no_store({"success": False, "error": "Corps JSON attendu."}, 400)
    ref = body.get("ref")
    if not isinstance(ref, str) or not _ENTRY_ID.match(ref):
        return _bad_id()
    return _relay("POST", "/rp-archive/me/dates",
                  json={"ref": ref, "part": body.get("part"), "written_on": body.get("written_on")})


@rp_archive_bp.route("/api/rp-archive/refused-texts", methods=["GET"])
@require_auth
def api_refused_texts():
    """Les textes effacés à la suite de MES refus, qui ne peuvent être redéposés
    tant que je ne les ai pas réautorisés (I8). Jamais le texte."""
    return _relay("GET", "/rp-archive/me/refused-texts")


@rp_archive_bp.route("/api/rp-archive/refused-texts/<int:row_id>/reauthorise", methods=["POST"])
@require_auth
def api_reauthorise_refused(row_id):
    """Réautorisation explicite par la personne qui refusait (I8). Aucun champ
    du navigateur n'est transmis ; l'identifiant est un entier."""
    return _relay("POST", f"/rp-archive/me/refused-texts/{int(row_id)}/reauthorise")


@rp_archive_bp.route("/api/rp-archive/consent-requests", methods=["GET"])
@require_auth
def api_consent_requests():
    """Lu par le bandeau du site à la connexion. Aucun message n'est envoyé :
    ni MP Discord, ni e-mail."""
    return _relay("GET", "/rp-archive/me/consent-requests")
