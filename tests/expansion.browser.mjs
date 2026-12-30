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
    await page.tap('#boards-open');
    await page.tap('#break-start');
    await page.waitForSelector('#arena[data-board-x]');
    assert.equal((await state()).boardBest, second.boardBest);
    await home();
    assert.equal((await state()).boardAttempt, undefined);
    console.log('Breaking: two contacts, automatic rearm, persisted best, both entry points');
    await page.click('#boards-open');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#board-select', { state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'boards-open');
    await page.tap('#boards-open');
    await page.tap('#moving-start');
    await page.waitForSelector('#arena[data-board-streak="0"][data-board-x]');
    // Circle the very first rack with its one-time hint still visible.
    // A reversed camera used to create a negative-width HUD obstacle.
    await page.keyboard.down('d');
    await page.waitForFunction(() => Number(document.querySelector('#arena').dataset.x) > 0.8, null, { timeout: 4500 });
    await page.keyboard.up('d');
    const behind = await state();
    assert.ok(+behind.boardX > 0 && +behind.boardX < 844 && +behind.boardY > 50 && +behind.boardY < 390);
    assert.deepEqual(errors, []);
    await home();
    await page.tap('#boards-open');
    await page.tap('#moving-start');
    await page.waitForSelector('#arena[data-board-streak="0"][data-board-x]');
    const start = await state();
    assert.equal(start.boardBest, '0');
    assert.equal(start.arcadeStage, '1');
    assert.equal(start.arcadeScore, '0');
    assert.equal(start.arcadeBest, '0');
    assert.equal(start.boardCount, '3');
    await page.waitForFunction(
        (y) => Math.abs(+document.querySelector('#arena').dataset.boardY - y) > 16,
        +start.boardY,
        { timeout: 3500 },
    );
    for (let i = 0; i < 4 && (await state()).boardBest === '0'; i++) {
        const d = await state();
        if (i % 2) await page.mouse.click(+d.boardX, +d.boardY);
        else await page.touchscreen.tap(+d.boardX, +d.boardY);
        await page.waitForFunction(
            (prev) => {
                const d = document.querySelector('#arena').dataset;
                return (
                    d.boardReady === 'true' &&
                    (d.boardAttempt !== prev.boardAttempt || d.boardMisses !== prev.boardMisses)
                );
            },
            d,
            { timeout: 5000 },
        );
    }
    assert.equal((await state()).boardStreak, '1');
    const points = (await state()).arcadeScore;
    assert.ok(+points > 0 && +points <= 3);
    await page.waitForFunction(
        (x) => Math.abs(+document.querySelector('#arena').dataset.boardX - x) > 30,
        +start.boardX,
        { timeout: 4500 },
    );
    await page.tap('#game-menu');
    await page.waitForSelector('#pause-panel[open]');
    await page.waitForTimeout(250);
    const stopped = await state();
    await page.waitForTimeout(1100);
    assert.equal((await state()).arcadeSeconds, stopped.arcadeSeconds);
    await page.tap('#resume');
    await page.waitForSelector('#arcade-result[open]', { timeout: 45000 });
    assert.equal(await page.innerText('#arcade-total'), points);
    assert.ok((await page.innerText('#arcade-title')).includes(6 - Number(points) + '점'));
    assert.equal((await state()).arcadeSeconds, '0');
    await page.tap('#arcade-retry');
    await page.waitForSelector('#arena[data-board-x][data-arcade-score="0"]');
    assert.equal((await state()).arcadeBest, points);
    assert.ok(+(await state()).arcadeSeconds > 20);
    await page.reload();
    await page.waitForSelector('#arena[data-board-streak="0"][data-board-x]');
    assert.equal((await state()).boardBest, '1');
    assert.equal((await state()).arcadeBest, points);
    assert.equal((await state()).arcadeScore, '0');
    await home();
    await page.tap('#boards-open');
    assert.equal(await page.innerText('#moving-badge'), '최고 ' + points + '점 · 연속 1회');
    assert.equal(await page.innerText('#break-badge'), '최고 ' + second.boardBest + '장');
    await page.tap('#boards-close');
    console.log('Moving target: displacement, contact, independent records, keyboard and touch navigation');
    await page.tap('#ring-start');
    await page.waitForSelector('body[data-ring] #arena[data-match-phase="fighting"]');
    assert.equal((await state()).playerHealth, '200');
    assert.match(await page.innerText('#opponent-name'), /하람/);
    assert.ok(await page.locator('#board-hud').isHidden());
    assert.ok((await page.innerText('#cue')).includes('절벽'));
    await page.keyboard.down('a');
    await page.waitForSelector('#player-health-meter', { state: 'visible' });
    await page.waitForSelector('.player-gauge[data-outside]', { timeout: 4000 });
    await page.waitForSelector('#arena[data-ring-loss="player"]', { timeout: 5000 });
    await page.keyboard.up('a');
    assert.equal((await state()).playerHealth, '200');
    assert.equal((await state()).matchReason, 'ring');
    await page.waitForSelector('#match-result[open]');
    assert.equal((await state()).winner, 'opponent');
    assert.match(await page.innerText('#match-result-reason'), /절벽/);
    await page.tap('#restart-match');
    await page.waitForSelector('body[data-ring] #arena[data-match-phase="fighting"][data-ring-loss=""]');
    assert.equal((await state()).ringFall, '');
    assert.ok(await page.locator('#cue').isHidden());
    await page.keyboard.down('a');
    await page.waitForSelector('#match-result[open]', { timeout: 7000 });
    await page.keyboard.up('a');
    await page.tap('#ring-next');
    await page.waitForSelector('body[data-ring] #arena[data-match-phase="fighting"]');
    assert.match(await page.innerText('#opponent-name'), /태산/);
    await home();
    console.log('Cliff: full-health fall, one-time hint, rematch and next rival passed.');
    await page.tap('#match-start');
    await page.waitForSelector('#arena[data-match-phase="fighting"]');
    assert.equal(await page.locator('body[data-ring]').count(), 0);
    assert.equal(await page.innerText('#opponent-name'), '상대');
    assert.ok((await state()).ringLoss === undefined);
    assert.equal((await state()).ringFall, undefined);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
