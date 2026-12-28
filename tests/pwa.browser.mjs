import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const url = new URL('bloom-taekwondo/', process.env.SITE).href;
    await page.goto(url + '?from=share');
    await page.waitForSelector('#practice-start:enabled');
    const manifest = await page.evaluate(async () =>
        (await fetch(document.querySelector('link[rel="manifest"]').href)).json(),
    );
    assert.equal(manifest.display, 'standalone');
    assert.equal(new URL(manifest.scope, url).href, url);
    assert.equal(new URL(manifest.start_url, url).href, url);
    assert.deepEqual(
        manifest.icons.map((i) => i.sizes),
        ['192x192', '512x512', '512x512'],
    );
    assert.equal(manifest.icons[2].purpose, 'maskable');
    for (const [path, w, h] of [
        ['pwa/share.png', 1200, 630],
        ['pwa/apple-touch-icon.png', 180, 180],
        ...manifest.icons.map((icon) => [icon.src, ...icon.sizes.split('x').map(Number)]),
    ]) {
        const response = await context.request.get(url + path);
        const bytes = await response.body();
        assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [w, h]);
    }
    await page.waitForFunction(
        async () => {
            const entry = document.querySelector('link[data-gamekit-preload]').href;
            return (
                navigator.serviceWorker.controller &&
                (await caches.match('index.html')) &&
                !!(await caches.match(entry))
            );
        },
        null,
        { timeout: 15000 },
    );
    await page.close();
    await context.setOffline(true);
    const offline = await context.newPage();
    for (const mode of ['practice', 'match']) {
        await offline.goto(url);
        await offline.waitForSelector('#' + mode + '-start:enabled');
        assert(await offline.locator('#online-start').isDisabled());
        await offline.locator('#' + mode + '-start').tap();
        await offline.waitForSelector('body[data-screen="' + mode + '"] canvas[data-x]');
    }
    await context.setOffline(false);
    await offline.waitForFunction(() => !document.getElementById('online-start').disabled);
    console.log('PWA icons, subpath, first-load offline practice, AI match and reconnect passed.');
} finally {
    await browser.close();
}
