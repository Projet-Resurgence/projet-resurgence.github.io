// The first-party DevHub SDK owns the banner, preferences and receipts.
//
// On a measured host the gateway serves the shared loader
// (`/runtime/engagement/assets/loader.js`): it opens the SDK once for the page
// and counts page views after consent. Without it (local stack), the site
// opens the SDK itself from PR_ENV, banner only, nothing measured.
let runtime;

function legacy(options) {
    return Promise.all([
        import('./engagement/sdk.js'),
        new Promise((resolve, reject) => {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = '/components/engagement/vendor/cookieconsent.css';
            css.onload = resolve;
            css.onerror = reject;
            document.head.append(css);
        }),
    ]).then(([{ createDevHub }]) => createDevHub(options));
}

export function loadEngagement() {
    const options = window.PR_ENV?.engagement;
    if (!options) return Promise.resolve(null);
    // The footer carries its own privacy buttons.
    window.__prPreferencesLink = false;
    runtime ??= import('/runtime/engagement/assets/loader.js')
        .then(() => window.__prEngagement)
        .catch(() => null)
        .then((shared) => shared ?? legacy(options))
        .catch(() => {
            console.warn('Préférences de confidentialité indisponibles');
            return null;
        });
    return runtime;
}
