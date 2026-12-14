"""La page publique « Applications » : chaque plateforme, depuis le manifeste.

Les applications natives n'étaient proposées que dans Paramètres ›
Applications du tableau de bord, derrière une connexion. Cette page lit le
MÊME `manifest.json` que lui, sur le même service `client-downloads`, et rend
la liste côté serveur : aucun second circuit de distribution, aucun nom de
fichier écrit ici. Un fichier dont le nom ne correspond pas à ce que le
service publie est écarté, et un manifeste illisible donne une page qui le dit
plutôt qu'une liste vide.

Rien ne se télécharge sans un clic : la détection de plateforme, faite dans le
navigateur, ne fait que mettre une carte en avant.
"""
from __future__ import annotations

import os
import re

import requests
from flask import Blueprint, Response, render_template

applications_bp = Blueprint("applications", __name__)

CLIENT_DOWNLOADS_URL = os.getenv(
    "RESURGENCE_WEB_CLIENT_DOWNLOADS_URL", "http://client-downloads:80").rstrip("/")
# Resurgence-<X.Y.Z>-<plateforme> en production ; Resurgence-Preprod-<sha7>-<plateforme>
# (ou Resurgence-Dev-…) ailleurs : le canal et la construction sont dans le nom
# (Resurgence-Client/core/artifact-names.js, nommage du 14 décembre 2026).
APP_FILE = re.compile(
    r"^Resurgence(?:-Preprod|-Dev)?-(?:[0-9]{1,3}\.[0-9]{1,2}\.[0-9]{1,2}|[0-9a-f]{7})-[a-z0-9-]+\.(zip|tar\.gz|apk)$")
#: Ordre et libellés des sections ; une plateforme absente du manifeste n'est
#: pas affichée, une plateforme inconnue du manifeste non plus.
PLATFORMS = (
    ("windows", "Windows"),
    ("macos", "macOS"),
    ("linux", "Linux"),
    ("android", "Android"),
)
PAGE = {
    "meta_title": "Applications — Projet Résurgence",
    "meta_description": (
        "Téléchargez l'application Projet Résurgence pour Windows, macOS, Linux "
        "ou Android : même compte, mêmes données que le site."
    ),
    "nav_page": "",
}


def human_size(size) -> str:
    """6703329 -> « 6,4 Mo » (octets en puissances de 1024, virgule française)."""
    try:
        megabytes = int(size) / (1024 * 1024)
    except (TypeError, ValueError):
        return ""
    text = f"{megabytes:.0f}" if megabytes >= 100 else f"{megabytes:.1f}"
    return text.replace(".", ",") + " Mo"


MONTHS = ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
          "novembre", "décembre")


def build_label(manifest: dict) -> str:
    """« Résurgence · Préproduction · construite le 6 décembre 2026 · révision db5c6e3 ».

    Pour une construction hors release, dont la version reste « 0.0.0 » à
    dessein : ce que le manifeste dit d'elle, canal, date et révision source —
    la même présentation que dans les applications (Compte › À propos). Chaque
    champ est validé et omis s'il manque ; sans canal connu, c'est une
    « construction hors release », pas une préproduction supposée."""
    channel = {"preprod": "Préproduction", "production": "Production"}.get(manifest.get("channel"))
    parts = ["Résurgence", channel or "Construction hors release"]
    stamp = re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)T\d\d:\d\d:\d\dZ", str(manifest.get("generated_at") or ""))
    if stamp and 1 <= int(stamp[2]) <= 12 and 1 <= int(stamp[3]) <= 31:
        day = int(stamp[3])
        parts.append(f"construite le {'1er' if day == 1 else day} {MONTHS[int(stamp[2]) - 1]} {stamp[1]}")
    revision = manifest.get("revision")
    if isinstance(revision, str) and re.fullmatch(r"[0-9a-f]{7,40}", revision):
        parts.append(f"révision {revision[:7]}")
    return " · ".join(parts)


def read_manifest() -> dict | None:
    """{version, platforms: [{key, label, builds: [...]}]} ou None si indisponible."""
    try:
        response = requests.get(f"{CLIENT_DOWNLOADS_URL}/telecharger/manifest.json", timeout=5)
        response.raise_for_status()
        manifest = response.json()
    except (requests.RequestException, ValueError):
        return None
    builds: dict[str, list[dict]] = {}
    for item in manifest.get("files") or []:
        name = str(item.get("file") or "")
        platform = str(item.get("platform") or "")
        if not APP_FILE.match(name) or platform not in dict(PLATFORMS):
            continue
        digest = str(item.get("sha256") or "")
        builds.setdefault(platform, []).append({
            "label": str(item.get("label") or dict(PLATFORMS)[platform]),
            "hint": str(item.get("hint") or ""),
            "arch": str(item.get("arch") or ""),
            "file": name,
            "url": f"/telecharger/{name}",
            "size": human_size(item.get("size")),
            "sha256": digest if re.fullmatch(r"[0-9a-f]{64}", digest) else "",
        })
    platforms = [{"key": key, "label": label, "builds": builds[key]}
                 for key, label in PLATFORMS if builds.get(key)]
    if not platforms:
        return None
    version = str(manifest.get("version") or "")
    # « 0.0.0 » est la version des constructions hors release (préproduction) :
    # ce n'est pas une version à annoncer.
    shown = version if re.fullmatch(r"[0-9.]{1,12}", version) and version != "0.0.0" else ""
    return {"version": shown, "build": "" if shown else build_label(manifest), "platforms": platforms}


@applications_bp.route("/applications")
@applications_bp.route("/applications/")
def page_applications():
    from settings import PUBLIC_URL

    apps = read_manifest()
    response = Response(render_template(
        "applications.html", page=PAGE, slug="applications", apps=apps, public_url=PUBLIC_URL),
        status=200 if apps else 503)
    # La liste change à chaque release ; la page ne doit pas survivre à l'une d'elles.
    response.headers["Cache-Control"] = "no-cache"
    return response
