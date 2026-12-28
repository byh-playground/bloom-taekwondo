import { registerPwa } from '../../sdk/pwa.js';

export function enableInstallation() {
    if (window.top !== window || !document.querySelector('link[rel="manifest"]') || !navigator.serviceWorker) return;
    const button = document.getElementById('install-game');
    const report = (error) => console.warn('태권도 앱 설치 준비 실패', error);
    const pwa = registerPwa({
        serviceWorker: './sw.js',
        onError: report,
        onInstallable: () => {
            button.hidden = false;
        },
    });
    button.addEventListener('click', () => {
        button.hidden = true;
        if (pwa.installable) pwa.install().catch(report);
    });
    window.addEventListener('appinstalled', () => {
        button.hidden = true;
    });

    // First navigation and module preload happen before the worker takes control.
    // Revalidate through its normal fetch handler once, without reloading a running match.
    if (!navigator.serviceWorker.controller) {
        navigator.serviceWorker.addEventListener(
            'controllerchange',
            async () => {
                try {
                    const files = [
                        'index.html',
                        'manifest.webmanifest',
                        ...Array.from(document.querySelectorAll('link[data-gamekit-preload]'), (link) => link.href),
                    ];
                    await Promise.all(
                        files.map(async (file) => {
                            const response = await fetch(file);
                            if (!response.ok) throw Error(file + ' ' + response.status);
                            await response.arrayBuffer();
                        }),
                    );
                } catch (error) {
                    report(error);
                }
            },
            { once: true },
        );
    }
}
