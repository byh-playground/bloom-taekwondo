import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { build } from 'esbuild';

// Drive the actual HUD on the shipped markup with deterministic confirmed-health samples.
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--disable-webgl'],
});
try {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
    const html = await readFile('index.html', 'utf8');
    const code = await build({
        entryPoints: ['src/dojang/dojang-hud.js'],
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'HUD',
    });
    await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''));
    await page.addScriptTag({ content: code.outputFiles[0].text });
    await page.evaluate(() => {
        const id = (name) => document.getElementById(name);
        document.body.dataset.screen = 'match';
        id('match-hud').hidden = false;
        window.hud = new window.HUD.DojangHud(id('arena'), id);
        window.hud.health('player', 200, 200);
        window.hud.health('opponent', 200, 200);
    });
    const paint = (hp) => page.evaluate((hp) => window.hud.health('opponent', hp, hp === null ? null : 200), hp);
    const meter = page.locator('#opponent-health-meter');
    const fill = meter.locator('.health-fill'),
        echo = meter.locator('.health-echo');
    assert.equal(await meter.getAttribute('aria-valuemax'), '200');
    assert.equal((await fill.boundingBox()).width, (await echo.boundingBox()).width);
    assert.equal(await meter.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await paint(179);
    assert.equal(await page.locator('#opponent-loss').textContent(), '−21');
    assert.equal(await meter.getAttribute('aria-valuenow'), '179');
    const active = await meter.evaluate((el) => el.getAnimations({ subtree: true }).length);
    assert.ok(active > 0);
    await paint(179);
    assert.equal(await meter.evaluate((el) => el.getAnimations({ subtree: true }).length), active);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await paint(50);
    assert.equal(await page.locator('.opponent-gauge').getAttribute('data-critical'), '');
    assert.equal(await meter.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    assert.equal((await fill.boundingBox()).width, (await echo.boundingBox()).width);
    await paint(0);
    assert.equal(await fill.evaluate((el) => el.getBoundingClientRect().width), 0);
    await paint(null);
    await paint(200);
    assert.equal(await page.locator('#opponent-loss').textContent(), '');
    assert.equal(await page.locator('.opponent-gauge').getAttribute('data-critical'), null);
    assert.equal(await page.locator('#opponent-health').textContent(), '200');
    console.log('Health: full, damage, confirmed duplicate, critical, reduced motion, KO and reset passed.');
} finally {
    await browser.close();
}
