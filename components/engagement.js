// The first-party DevHub SDK owns the banner, preferences and receipts.
let runtime;

export function loadEngagement() {
    const options = window.PR_ENV?.engagement;
    if (!options) return Promise.resolve(null);
    runtime ??= Promise.all([
        import('./engagement/sdk.js'),
        new Promise((resolve, reject) => {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = '/components/engagement/vendor/cookieconsent.css';
            css.onload = resolve;
            css.onerror = reject;
            document.head.append(css);
        }),
    ]).then(([{ createDevHub }]) => createDevHub(options)).catch(() => {
        console.warn('Préférences de confidentialité indisponibles');
        return null;
    });
    return runtime;
}
