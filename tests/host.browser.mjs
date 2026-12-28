import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const browser = await chromium.launch({
    args: ['--disable-webgl'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
    const site = process.env.SITE;
    const portable = pathToFileURL('portable.html').href;
    const scenarios = [
        ...(site
            ? [
                  { label: 'transfer', url: site, mobile: false },
                  { label: 'shared', url: site + '?isolation=shared', mobile: true },
              ]
            : []),
        { label: 'inline', url: site || portable, mobile: true, fallback: true },
        { label: 'portable', url: portable, mobile: false },
    ];
    if (site) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
            await page.addInitScript(() => {
                const NativeWorker = window.Worker;
                let hidden = false;
                Object.defineProperty(document, 'hidden', { get: () => hidden });
                window.hideDuringLoad = () => {
                    hidden = true;
                    document.dispatchEvent(new Event('visibilitychange'));
                };
                window.revealAfterLoad = () => {
                    hidden = false;
                    document.dispatchEvent(new Event('visibilitychange'));
                };
                window.__localClocks = [];
                window.Worker = class extends NativeWorker {
                    constructor(...args) {
                        super(...args);
                        const holdReady = (event) => {
                            if (event.data?.kind !== 'ready') return;
                            event.stopImmediatePropagation();
                            this.removeEventListener('message', holdReady);
                            window.releaseHost = () =>
                                this.dispatchEvent(new MessageEvent('message', { data: event.data }));
                        };
                        this.addEventListener('message', holdReady);
                        this.addEventListener('message', ({ data }) => {
                            if (data.event?.type === 'pose-published' && data.event.context.type === 'local')
                                window.__localClocks.push(data.event.metadata.clock);
                        });
                    }
                };
            });
            await page.goto(site);
            await page.waitForFunction(() => !!window.releaseHost);
            await page.locator('#practice-start').tap();
            await page.evaluate(() => window.hideDuringLoad());
            await page.evaluate(() => window.releaseHost());
            await page.waitForFunction(() => window.__localClocks.length > 0);
            await page.waitForSelector('#pause-panel:not([hidden])');
            const frozen = await page.evaluate(() => window.__localClocks.at(-1));
            await page.waitForTimeout(450);
            assert.equal(
                await page.evaluate(() => window.__localClocks.at(-1)),
                frozen,
                'hidden startup does not tick',
            );
            await page.evaluate(() => window.revealAfterLoad());
            await page.locator('#resume').tap();
            const resumed = await page.waitForFunction(
                (clock) => window.__localClocks.find((t) => t > clock) || false,
                frozen,
                { polling: 20 },
            );
            assert.ok((await resumed.jsonValue()) - frozen <= 0.11, 'resume does not catch up hidden duration');
            await page.touchscreen.tap(252, 416);
            await page.waitForFunction(() => document.querySelector('#hits').textContent === '01');
            console.log('Actual delayed host start hidden/paused lifecycle and fresh touch passed');
        } finally {
            await page.close();
        }
    }
    for (const { label, url, mobile, fallback } of scenarios) {
        const page = await browser.newPage({
            viewport: mobile ? { width: 390, height: 844 } : { width: 960, height: 600 },
            hasTouch: mobile,
        });
        const errors = [],
            diagnostics = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => diagnostics.push(m.text()));
        if (fallback)
            await page.addInitScript(() => {
                window.Worker = undefined;
            });
        try {
            await page.goto(url);
            await page.locator('#practice-start')[mobile ? 'tap' : 'click']();
            await page.waitForSelector('canvas[data-simulation-mode][data-last-id="0"]');
            const mode = await page.locator('canvas').getAttribute('data-simulation-mode');
            if (label === 'portable') {
                assert.ok(['transfer', 'inline'].includes(mode));
            } else assert.equal(mode, label);
            if (mode === 'inline') assert.ok(diagnostics.some((m) => m.includes('downgraded to inline')));
            if (mobile) await page.touchscreen.tap(252, 416);
            else await page.mouse.click(561, 291);
            await page.waitForFunction(() => document.querySelector('#hits').textContent === '01');
            await page.locator('#reset')[mobile ? 'tap' : 'click']();
            await page.waitForSelector('canvas[data-last-id="0"]');
            assert.deepEqual(errors, []);
            console.log('Actual practice host adapter', label, mode, 'hit/reset passed');
        } finally {
            await page.close();
        }
    }
} finally {
    await browser.close();
}
