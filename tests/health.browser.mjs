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
    const clock = async (remaining) =>
        page.evaluate((remaining) => {
            window.hud.match(
                { playerHealth: 200, opponentHealth: 200, maxHealth: 200, phase: 'fighting', remaining },
                'fighting',
            );
            const timer = document.getElementById('match-time');
            return [timer.textContent, timer.parentElement.hasAttribute('data-urgent')];
        }, remaining);
    assert.deepEqual(await clock(60), ['60', false]);
    assert.deepEqual(await clock(30), ['30', false]);
    assert.deepEqual(await clock(9.1), ['10', true]);
    assert.deepEqual(await clock(0), ['00', true]);
    assert.deepEqual(await clock(60), ['60', false]);
    await page.evaluate(() => {
        for (const bar of document.querySelectorAll('.stamina')) {
            bar.hidden = false;
            bar.querySelector('b').textContent = '100';
        }
        for (const count of document.querySelectorAll('.poise-caption b')) count.textContent = '48';
    });
    for (const [width, height] of [
        [568, 320],
        [844, 390],
        [390, 844],
        [320, 640],
        [1280, 720],
    ]) {
        await page.setViewportSize({ width, height });
        const bounds = await page.evaluate(() => {
            const hud = document.getElementById('match-hud').getBoundingClientRect();
            const meters = Array.from(document.querySelectorAll('.stamina div,.poise-track')).map(
                (el) => el.getBoundingClientRect().width,
            );
            return {
                height: hud.height,
                narrowest: Math.min(...meters),
                overlap: document.querySelector('header').getBoundingClientRect().top < hud.bottom,
            };
        });
        assert.ok(
            bounds.height <= (width <= 844 ? 44 : 50) && bounds.narrowest >= 16 && !bounds.overlap,
            JSON.stringify({ width, ...bounds }),
        );
    }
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
