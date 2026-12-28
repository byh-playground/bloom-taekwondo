import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (e) => {
        if (e.type() === 'error') errors.push(e.text());
    });
    await page.context().setOffline(true);
    const url = pathToFileURL('opening-preview.html').href;
    await page.goto(url + '?frame=0');
    await page.waitForFunction(() => typeof window.drawOpening === 'function', null, { timeout: 6000 });
    const frames = await page.evaluate(() =>
        [0.64, 2.39, 4.48, 6.44, 8.35, 9.66, 11.82, 13.33, 14.91, 16.55, 18.35, 19.54, 20.99].map((t) => {
            const stats = window.drawOpening(t);
            const surface = document.querySelector('canvas');
            return { t, ...stats, bytes: surface.toDataURL('image/jpeg').length };
        }),
    );
    console.log('Film frames', frames);
    assert(frames.every((f) => f.bytes > 8000 && f.calls > 0));
    assert.equal(new Set(frames.map((f) => f.shaders)).size, 1, 'No first-use shader compilations after warmup');
    await page.goto(url);
    assert.equal(await page.locator('body').innerText(), '');
    const c = page.locator('canvas');
    const area = await c.boundingBox();
    assert(Math.abs(area.width / area.height - 16 / 9) < 0.01);
    await page.waitForTimeout(500);
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    const still = await page.screenshot();
    await page.waitForTimeout(200);
    assert.deepEqual(await page.screenshot(), still);
    await c.tap();
    await page.waitForTimeout(500);
    assert.notDeepEqual(await page.screenshot(), still);
    await page.setViewportSize({ width: 390, height: 844 });
    const rotated = await c.boundingBox();
    assert(Math.abs(rotated.width / rotated.height - 16 / 9) < 0.01);
    assert.deepEqual(errors, []);
    console.log('Silent opening: direct sampling, offline replay, pause and rotation passed.');
} finally {
    await browser.close();
}
