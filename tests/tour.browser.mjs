import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--disable-webgl'],
});
try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const url = process.env.SITE || pathToFileURL('portable.html').href;
    await page.goto(url);
    const leaveMatch = async () => {
        await page.tap('#game-menu');
        await page.tap('#pause-home');
        await page.waitForSelector('#main-menu');
    };
    await page.tap('#tour-start');
    await page.waitForSelector('#tour[open][data-page="visit"]');
    assert.equal(await page.locator('#tour-film').isVisible(), false);
    assert.equal(await page.innerText('#tour-title'), '민재');
    assert.equal(await page.innerText('#tour-roster'), '관원 1명');
    assert.equal(await page.locator('#tour-stamps button:disabled').count(), 3);
    assert.equal(await page.locator('#arena').getAttribute('data-player-health'), null);
    await page.tap('#tour-action');
    await page.waitForSelector('canvas[data-player-health="200"]');
    assert.equal(await page.innerText('#opponent-name'), '민재');
    await leaveMatch();
    await page.tap('#tour-start');
    await page.waitForSelector('#tour[open][data-page="visit"]');
    await page.tap('#tour-action');
    await page.waitForSelector('canvas[data-player-health="200"]');
    assert.equal(await page.innerText('#opponent-name'), '민재');
    await leaveMatch();
    await page.tap('#match-start');
    await page.waitForSelector('canvas[data-player-health="200"]');
    assert.equal(await page.innerText('#opponent-name'), '상대');
    await leaveMatch();
    // Reopen an existing invitation. Physical win conditions are exercised in rivals.mjs.
    await page.evaluate(() =>
        localStorage.setItem('bloom-taekwondo/tour/invitation', JSON.stringify({ schema: 1, revision: 3, cleared: 3 })),
    );
    await page.reload();
    await page.tap('#tour-start');
    await page.waitForSelector('#tour[open][data-page="visit"]');
    assert.equal(await page.innerText('#tour-title'), '서진');
    assert.equal(await page.innerText('#tour-roster'), '관원 9명');
    assert.match(await page.innerText('#tour-tag'), /천하태권도/);
    assert.equal(await page.locator('#tour-stamps [data-won="true"]').count(), 3);
    await page.setViewportSize({ width: 568, height: 320 });
    await page.tap('#tour-action');
    await page.waitForSelector('canvas[data-player-health="200"]');
    assert.equal(await page.innerText('#opponent-name'), '서진');
    await leaveMatch();
    await page.evaluate(() =>
        localStorage.setItem('bloom-taekwondo/tour/invitation', JSON.stringify({ schema: 1, revision: 4, cleared: 4 })),
    );
    await page.reload();
    await page.tap('#tour-start');
    await page.waitForSelector('#tour[open][data-page="ending"]');
    assert.equal(await page.innerText('#tour-roster'), '관원 16명');
    await page.tap('#tour-action');
    assert.equal(await page.innerText('#tour-roster'), '관원 16명');
    assert.equal(await page.locator('#tour-stamps button:disabled').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Tour invitation, locked stages, menu re-entry, quick match isolation and saved final passed.');
} finally {
    await browser.close();
}

// A real WebGL film uses its own canvas. A skip must not leak into a live attack.
const filmBrowser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    const page = await filmBrowser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const url = new URL(process.env.SITE || pathToFileURL('portable.html').href);
    url.searchParams.set('debug', '1');
    await page.goto(url.href);
    const visit = '#tour[open][data-page="visit"]';
    const film = '#tour-film canvas[data-renderer="webgl2"]';
    await page.tap('#tour-start');
    await page.waitForSelector(film);
    assert.equal(await page.locator('#arena').getAttribute('data-player-health'), null);
    await page.waitForFunction(() => window.dojangSound().beds.includes('flower') && window.dojangSound().played > 0);
    const frame = await page.locator(film).boundingBox();
    assert.ok(Math.abs(frame.width / frame.height - 16 / 9) < 0.01);
    await page.tap('#tour-film');
    await page.waitForSelector(visit);
    assert.equal(await page.locator('#tour-film canvas').count(), 0);
    assert.equal(await page.innerText('#tour-title'), '민재');
    assert.equal(await page.evaluate(() => window.dojangSound().voices), 0);
    await page.reload();
    await page.waitForSelector(visit);
    await page.tap('#tour-recap');
    await page.waitForSelector(film);
    await page.keyboard.press('Enter');
    await page.waitForSelector(visit);
    await page.tap('#tour-action');
    await page.waitForSelector('#tour-film[data-film="entrance"] canvas[data-renderer="webgl2"]');
    assert.equal(await page.locator('#arena').getAttribute('data-player-health'), null);
    await page.tap('#tour-film');
    await page.waitForSelector('canvas[data-player-health="200"][data-last-id="0"]');
    assert.deepEqual(errors, []);
    await page.close();
    const reduced = await filmBrowser.newPage({ reducedMotion: 'reduce' });
    await reduced.goto(process.env.SITE || pathToFileURL('portable.html').href);
    await reduced.click('#tour-start');
    await reduced.waitForSelector(visit);
    assert.equal(await reduced.locator('#tour-film canvas').count(), 0);
    console.log('WebGL opening, skip, first-visit persistence, recap and reduced motion passed.');
} finally {
    await filmBrowser.close();
}
