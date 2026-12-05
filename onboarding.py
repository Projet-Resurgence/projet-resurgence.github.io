"""Où en est le visiteur connecté de son entrée en jeu (site#12).

Le guide montrait toujours la même chose : étape 1 « faite », étape 2 « en
cours », quel que soit le compte. Un candidat dont la fiche attendait le staff,
ou dont la fiche venait d'être refusée, relisait « remplissez la fiche » et
pouvait croire qu'il fallait recommencer.

**Aucun état n'est tenu ici, ni dans le navigateur.** L'étape se déduit à
chaque lecture de ce que le serveur sait déjà :

* le siège de gouvernement (`/government/player/<id>`), relu maintenant plutôt
  que pris dans le jeton du site, qui date de la connexion — un pays accepté
  depuis apparaît tout de suite ;
* les demandes d'entrée en jeu de l'auteur (`/player-requests/mine`) : fiche
  de création, candidature à un gouvernement, reprise d'un pays vacant. Le
  brouillon d'une fiche est une ligne serveur (`draft`) : c'est lui, et lui
  seul, qui fait « reprendre une fiche commencée » sur un autre appareil.

L'auteur vient du jeton signé, jamais de la requête : un paramètre `author_id`
est ignoré, et personne ne lit la demande d'un autre.

Une API injoignable donne un 503 et rien d'autre : afficher une étape devinée
serait annoncer une réussite (ou un refus) que personne n'a prononcé.
"""

from __future__ import annotations

from urllib.parse import quote, urlencode

import requests
from flask import Blueprint, jsonify, request

from auth_guard import require_auth
from settings import DASHBOARD_PUBLIC_URL, PR_API_URL, PUBLIC_URL, WEBAUTH_PUBLIC_URL

onboarding_bp = Blueprint("onboarding", __name__)

#: Les trois portes d'entrée en jeu, mêmes types que la file PR_API.
ENTRY_KINDS = ("country_creation", "government_join", "country_takeover")
OPEN_STATUSES = ("changes_requested", "submitted", "draft")
#: Où le guide revient après une connexion ou une association Discord.
GUIDE_PATH = "/guide#progression"


class Unavailable(Exception):
    """PR_API n'a pas répondu de façon exploitable."""


def _pr_api_get(path: str, **kwargs):
    return requests.get(f"{PR_API_URL}{path}", timeout=8, **kwargs)


def current_country(discord_id: str):
    """(country_id, nom) du gouvernement où siège le joueur, ou (None, None)."""
    try:
        response = _pr_api_get(f"/government/player/{quote(discord_id, safe='')}")
    except requests.RequestException as exc:
        raise Unavailable() from exc
    if response.status_code == 404:
        return None, None
    if response.status_code != 200:
        raise Unavailable()
    country_id = ((response.json() or {}).get("data") or {}).get("country_id")
    if not country_id:
        return None, None
    return int(country_id), country_name(country_id)


def country_name(country_id):
    """Le nom public d'un pays, ou None : un confort, jamais une condition."""
    try:
        summary = _pr_api_get(f"/countries/{int(country_id)}")
        if summary.status_code == 200:
            body = summary.json() or {}
            data = body.get("data", body) if isinstance(body, dict) else {}
            return data.get("name") or data.get("country_name")
    except (requests.RequestException, ValueError, TypeError):
        pass
    return None


def entry_requests(discord_id: str) -> list[dict]:
    """Les demandes d'entrée en jeu de CE joueur, les plus récentes d'abord."""
    try:
        response = _pr_api_get("/player-requests/mine", params={"author_id": discord_id})
        body = response.json() or {}
    except (requests.RequestException, ValueError) as exc:
        raise Unavailable() from exc
    if response.status_code != 200 or not body.get("success"):
        raise Unavailable()
    rows = [row for row in body.get("data") or []
            if row.get("kind") in ENTRY_KINDS
            # Défense en profondeur : la liste est filtrée par PR_API, mais une
            # ligne d'un autre auteur ne doit jamais atteindre ce navigateur.
            and str(row.get("submitted_by") or "") == discord_id]
    return sorted(rows, key=lambda row: row.get("id") or 0, reverse=True)


def pick_request(rows: list[dict]):
    """La demande qui décide de l'étape.

    Une demande ouverte passe avant une demande close : une correction attendue
    d'abord (le joueur a la main), puis une demande en attente, puis un
    brouillon. Sans demande ouverte, la plus récente des closes.
    """
    for status in OPEN_STATUSES:
        for row in rows:
            if row.get("status") == status:
                return row
    return rows[0] if rows else None


def derive_step(country_id, rows) -> str:
    """L'étape, de l'état serveur seul. Fonction pure, testée sans réseau."""
    if country_id:
        return "playing"
    req = pick_request(rows)
    if req is None:
        return "start"
    return {
        "draft": "draft",
        "submitted": "waiting",
        "changes_requested": "changes_requested",
        "rejected": "rejected",
        # Acceptée mais plus aucun siège : le joueur a quitté (ou perdu) son
        # pays depuis. Le guide ne doit pas lui annoncer un pays qu'il n'a plus.
        "approved": "left",
    }.get(req.get("status"), "start")


def _request_view(req):
    if not req:
        return None
    payload = req.get("payload") or {}
    view = {
        "id": req.get("id"),
        "kind": req.get("kind"),
        "status": req.get("status"),
        "submitted_at": req.get("submitted_at"),
        "reviewed_at": req.get("reviewed_at"),
        # Le nom du pays proposé (fiche) ou visé (candidature, reprise) ;
        # rien d'autre de la fiche ne quitte le serveur.
        "country_name": (payload.get("country_name") if req.get("kind") == "country_creation"
                         else country_name(req["country_id"]) if req.get("country_id") else None),
    }
    if req.get("status") in ("rejected", "changes_requested"):
        view["review_comment"] = req.get("review_comment")
    return view


def _links(step: str) -> dict:
    entry = f"{DASHBOARD_PUBLIC_URL}/creer-mon-pays"
    if step == "link_discord":
        back = f"{PUBLIC_URL}/callback?{urlencode({'return_to': GUIDE_PATH})}"
        return {"primary": {
            "label": "Associer mon compte Discord",
            "href": f"{WEBAUTH_PUBLIC_URL}/sso/link/discord?{urlencode({'return_to': back})}"}}
    if step == "playing":
        return {"primary": {"label": "Ouvrir mon tableau de bord",
                            "href": f"{DASHBOARD_PUBLIC_URL}/overview"}}
    label = {
        "start": "Entrer en jeu",
        "draft": "Reprendre ma fiche",
        "waiting": "Consulter ma demande",
        "changes_requested": "Corriger ma fiche",
        "rejected": "Déposer une nouvelle demande",
        "left": "Entrer de nouveau en jeu",
    }[step]
    return {"primary": {"label": label, "href": entry}}


@onboarding_bp.route("/api/me/onboarding")
@require_auth
def my_onboarding():
    discord_id = str(request.user.get("discord_id") or "")
    if not discord_id:
        # Les demandes de pays sont rattachées au compte Discord : sans lui,
        # aucune ne peut être déposée ni retrouvée.
        return jsonify({"success": True, "data": {
            "step": "link_discord", "request": None, "country": None,
            "links": _links("link_discord")}})
    try:
        country_id, country_name = current_country(discord_id)
        rows = [] if country_id else entry_requests(discord_id)
    except Unavailable:
        return jsonify({"success": False, "error":
                        "Votre progression est momentanément indisponible."}), 503
    step = derive_step(country_id, rows)
    return jsonify({"success": True, "data": {
        "step": step,
        "country": {"id": country_id, "name": country_name} if country_id else None,
        "request": None if country_id else _request_view(pick_request(rows)),
        "links": _links(step),
    }})
