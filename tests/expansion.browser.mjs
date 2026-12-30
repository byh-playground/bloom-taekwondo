import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--disable-webgl'],
});
try {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(process.env.SITE || pathToFileURL('portable.html').href);
    const arena = page.locator('#arena');
    const state = () => arena.evaluate((el) => ({ ...el.dataset }));
    const home = async () => {
        await page.tap('#game-menu');
        await page.tap('#pause-home');
        await page.waitForSelector('#match-start:enabled');
    };
    await page.tap('#practice-start');
    await page.waitForSelector('#arena[data-x]');
    await page.tap('#game-menu');
    await page.tap('#break-practice');
    await page.waitForSelector('#arena[data-board-x][data-board-ready="true"]');
    assert.equal((await state()).boardCount, '7');
    const kick = async (n) => {
        const d = await state();
        await page.touchscreen.tap(+d.boardX, +d.boardY);
        await page.waitForSelector('#arena[data-board-attempt="' + n + '"][data-board-ready="true"]', {
            timeout: 4000,
        });
        return state();
    };
    const first = await kick(1);
    assert.ok(+first.broken > 0 && +first.broken <= 7);
    assert.equal(+first.boardBest, +first.broken);
    const second = await kick(2);
    assert.equal(+second.boardBest, Math.max(+first.broken, +second.broken));
    await page.reload();
    await page.waitForSelector('#arena[data-board-attempt="0"][data-board-x]');
    assert.equal((await state()).boardBest, second.boardBest);
    await home();
    await page.tap('#break-start');
    await page.waitForSelector('#arena[data-board-x]');
    assert.equal((await state()).boardBest, second.boardBest);
    await home();
    assert.equal((await state()).boardAttempt, undefined);
    console.log('Breaking: two contacts, automatic rearm, persisted best, both entry points');
    await page.tap('#ring-start');
    await page.waitForSelector('body[data-ring] #arena[data-match-phase="fighting"]');
    assert.equal((await state()).playerHealth, '200');
    assert.match(await page.innerText('#opponent-name'), /하람/);
    assert.ok(await page.locator('#board-hud').isHidden());
    assert.ok((await page.innerText('#cue')).includes('넘어지면'));
    await page.keyboard.down('a');
    await page.waitForSelector('#player-health-meter', { state: 'visible' });
    await page.waitForSelector('.player-gauge[data-outside]', { timeout: 4000 });
    await page.keyboard.up('a');
    assert.equal((await state()).matchPhase, 'fighting');
    assert.equal((await state()).playerHealth, '200');
    await home();
    await page.tap('#match-start');
    await page.waitForSelector('#arena[data-match-phase="fighting"]');
    assert.equal(await page.locator('body[data-ring]').count(), 0);
    assert.equal(await page.innerText('#opponent-name'), '상대');
    assert.ok((await state()).ringLoss === undefined);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
