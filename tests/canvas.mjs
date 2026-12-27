import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({
    args: ['--disable-webgl'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
    const p = await browser.newPage({ viewport: { width: 960, height: 600 } });
    p.on('pageerror', console.error);
    await p.goto(process.env.SITE || pathToFileURL('portable.html').href);
    await p.locator('#practice-start').click();
    await p.waitForSelector('canvas[data-renderer="canvas"][data-x]');
    const first = await p.locator('canvas').screenshot();
    if (process.env.CAPTURE) await p.screenshot({ path: process.env.CAPTURE });
    await p.mouse.click(561, 291);
    await p.waitForFunction(() => document.querySelector('#hits').textContent === '01');
    assert.notDeepEqual(await p.locator('canvas').screenshot(), first);
    console.log('No-WebGL hit passed');
} finally {
    await browser.close();
}
