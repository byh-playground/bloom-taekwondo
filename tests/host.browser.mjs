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
