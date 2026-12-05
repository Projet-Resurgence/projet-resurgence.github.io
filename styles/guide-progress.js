// « Votre progression » sur le guide (site#12).
//
// L'étape vient du serveur (/api/me/onboarding : siège de gouvernement et
// demandes d'entrée en jeu, relus à chaque visite). Rien n'est retenu ici :
// aucun stockage navigateur, aucune étape devinée. Sans réponse exploitable, le
// panneau le dit et ne marque aucune étape comme franchie.
import PRAuth, { ready, apiFetch } from '../components/auth.js?v=1.0.0';

const panel = document.getElementById('progression');
const title = document.getElementById('progress-title');
const text = document.getElementById('progress-text');
const note = document.getElementById('progress-note');
const actions = document.getElementById('progress-actions');
const markers = Array.from(document.querySelectorAll('.v-steps__marker'));

// [étapes franchies, étape en cours] dans les cinq étapes du guide.
const MARKERS = {
    anonymous: [0, 1],
    link_discord: [0, 1],
    start: [1, 2],
    left: [1, 2],
    draft: [2, 3],
    changes_requested: [2, 3],
    waiting: [2, 3],
    rejected: [2, 3],
    playing: [3, 4],
};

function paintMarkers(step) {
    const [done, current] = MARKERS[step] || MARKERS.anonymous;
    markers.forEach((marker, index) => {
        marker.classList.toggle('is-done', index < done);
        marker.classList.toggle('is-current', index === current - 1);
    });
}

function quoted(name) {
    return name ? ` « ${name} »` : '';
}

function day(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return ` le ${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

function waitingCopy(req) {
    if (req.kind === 'government_join') {
        return ['Candidature en attente',
            `Votre candidature au gouvernement${req.country_name ? ` de ${req.country_name}` : ''}, envoyée${day(req.submitted_at)}, attend la réponse de ce pays. Inutile d'en déposer une autre.`];
    }
    if (req.kind === 'country_takeover') {
        return ['Reprise en attente du staff',
            `Votre demande de reprise${req.country_name ? ` de ${req.country_name}` : ''}, envoyée${day(req.submitted_at)}, attend l'arbitrage du staff. Inutile d'en déposer une autre.`];
    }
    return ['Demande en attente du staff',
        `Votre fiche${quoted(req.country_name)}, envoyée${day(req.submitted_at)}, attend l'arbitrage du staff. Inutile d'en déposer une autre : vous serez prévenu de la décision.`];
}

function copyFor(data) {
    const req = data.request || {};
    switch (data.step) {
    case 'link_discord':
        return ['Associez votre compte Discord',
            "Les demandes de pays sont rattachées à votre compte Discord : associez-le pour en déposer une ou retrouver la vôtre."];
    case 'start':
        return ['Aucune demande en cours',
            "Vous n'avez ni pays ni demande d'entrée en jeu. Fondez un pays, rejoignez un gouvernement ou reprenez un pays laissé sans joueur."];
    case 'draft':
        return ['Fiche commencée, pas encore envoyée',
            `Votre fiche${quoted(req.country_name)} est enregistrée sur votre compte. Reprenez-la là où vous l'avez laissée, depuis cet appareil ou un autre.`];
    case 'waiting':
        return waitingCopy(req);
    case 'changes_requested':
        return ['Correction demandée',
            `Le staff attend une modification de votre fiche${quoted(req.country_name)} avant de décider.`];
    case 'rejected':
        return ['Demande refusée',
            `Votre demande${quoted(req.country_name)} a été refusée${day(req.reviewed_at)}. Vous pouvez déposer une nouvelle fiche, ou rejoindre un pays existant.`];
    case 'left':
        return ['Vous ne siégez plus dans aucun pays',
            "Votre demande avait été acceptée, mais votre compte n'est plus au gouvernement d'aucun pays. Vous pouvez entrer de nouveau en jeu."];
    case 'playing': {
        const name = (data.country && data.country.name) || 'votre pays';
        return [`Vous jouez ${name}`,
            'Votre pays est actif : budget, constructions et diplomatie se passent sur le tableau de bord.'];
    }
    default:
        return null;
    }
}

function setAction(label, { href, onClick } = {}) {
    actions.replaceChildren();
    if (!label) return;
    const el = document.createElement(href ? 'a' : 'button');
    el.className = 'v-btn';
    el.textContent = label;
    if (href) el.href = href;
    else el.type = 'button';
    if (onClick) el.addEventListener('click', onClick);
    actions.append(el);
}

function setNote(label, body) {
    note.replaceChildren();
    note.hidden = !body;
    if (!body) return;
    const head = document.createElement('b');
    head.textContent = label;
    note.append(head, document.createTextNode(body));
}

function paint(step, heading, body) {
    panel.dataset.step = step;
    title.textContent = heading;
    text.textContent = body;
}

function paintAnonymous() {
    paint('anonymous', 'Reprenez là où vous en étiez',
        "Connectez-vous : le site retrouve votre fiche de pays, la décision du staff ou votre pays, sur n'importe quel appareil.");
    setNote();
    // Retour sur cette page, sa requête conservée, ancré sur ce panneau.
    const { pathname, search } = window.location;
    setAction('Se connecter', {
        href: `/connexion?next=${encodeURIComponent(`${pathname}${search}#progression`)}`,
    });
    paintMarkers('anonymous');
}

function paintError() {
    paint('error', 'Progression indisponible',
        "Impossible de lire l'état de votre demande pour le moment. Rien n'est perdu : réessayez dans quelques minutes.");
    setNote();
    setAction('Réessayer', { onClick: () => load() });
    // Aucune étape n'est marquée franchie sur une réponse qu'on n'a pas.
    paintMarkers('anonymous');
}

async function load() {
    panel.dataset.step = 'loading';
    const user = await ready();
    if (!user) {
        paintAnonymous();
        return;
    }
    let res = null;
    try {
        res = await apiFetch('/api/me/onboarding');
    } catch (e) {
        res = null;
    }
    const data = res && res.success && res.data;
    const copy = data && copyFor(data);
    if (!copy) {
        // Jeton expiré entre-temps : `apiFetch` l'a oublié sur le 401, on
        // repropose la connexion. Tout autre échec est une panne, dite telle.
        if (!PRAuth.getToken()) paintAnonymous();
        else paintError();
        return;
    }
    paint(data.step, copy[0], copy[1]);
    const req = data.request || {};
    if (data.step === 'rejected') setNote('Motif du refus', req.review_comment || '');
    else if (data.step === 'changes_requested') setNote('Ce que le staff demande', req.review_comment || '');
    else setNote();
    const primary = data.links && data.links.primary;
    setAction(primary && primary.label, { href: primary && primary.href });
    paintMarkers(data.step);
}

if (panel && title && text && note && actions) {
    load();
}
