import assert from 'node:assert/strict';
import { holdPresentation } from './presentation-fixture.mjs';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    // Exercise input on the Canvas renderer too. dojang.browser covers WebGL.
    args: ['--disable-webgl'],
});
try {
    const page = await browser.newPage({ viewport: { width: 568, height: 320 }, isMobile: true, hasTouch: true });
    // Hold matchmaking locally so the cancellation check cannot pair with a player.
    await page.routeWebSocket('**/matchmaking', () => {});
    await page.goto(process.env.SITE || pathToFileURL('portable.html').href);
    const focused = (selector) =>
        page.waitForFunction((s) => document.activeElement === document.querySelector(s), selector, { timeout: 4500 });
    await focused('#match-start');
    const start = await page.locator('#match-start').boundingBox();
    const online = await page.locator('#online-start').boundingBox();
    await page.tap('#online-start');
    await focused('#online-sparring');
    await page.keyboard.press('Escape');
    await focused('#online-start');
    await page.tap('#online-start');
    await page.tap('#online-ring');
    await focused('#online-cancel');
    assert.match(await page.innerText('#online-status'), /장외전/);
    assert.deepEqual(await page.locator('#online-cancel').boundingBox(), online);
    assert.deepEqual(await page.locator('#match-start').boundingBox(), start);
    await page.tap('#online-cancel');
    await focused('#online-start');
    await page.tap('#practice-start');
    await focused('canvas');
    await page.waitForSelector('#cue[data-placement]:visible');
    assert.equal(await page.innerText('#cue'), '샌드백을 눌러요');
    await page.keyboard.press('Escape');
    await focused('#resume');
    await page.keyboard.press('Escape');
    await focused('canvas');
    const menu = page.locator('#game-menu');
    const details = page.locator('#pause-panel details[open]');
    const practice = async () => {
        await menu.tap();
        await page.tap('#pause-home');
        await page.tap('#practice-start');
        await focused('canvas');
    };
    assert.equal(await page.locator('header nav button:visible').count(), 1);
    assert.equal(await page.locator('#home, #reset, #pause, #pause-restart, #duel-sound').count(), 0);
    assert.equal(await menu.getAttribute('aria-controls'), 'pause-panel');
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('p');
    await focused('#resume');
    await page.keyboard.press('p');
    await focused('canvas');
    await menu.tap();
    await focused('#resume');
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#online-menu-note').isVisible(), false);
    assert.equal(await details.count(), 0);
    for (const [id, content] of [
        ['controls', '#controls-guide'],
        ['guide', '#move-list'],
        ['sound', '#pause-sound'],
    ]) {
        const summary = page.locator('#' + id + '-details > summary');
        assert.equal(await page.locator(content).isVisible(), false);
        await summary.tap();
        await page.waitForSelector(content);
        assert.equal(await details.count(), 1);
        await summary.tap();
        await page.waitForSelector(content, { state: 'hidden' });
    }
    await page.tap('#resume');
    await focused('canvas');
    await page.tap('#open-guide');
    await page.waitForSelector('#guide-details[open] #move-list');
    await page.tap('#controls-details > summary');
    await page.waitForSelector('#controls-details[open] #controls-guide');
    assert.equal(await page.locator('#controls-guide tbody tr').count(), 5);
    assert.equal(await page.locator('#move-list').isVisible(), false);
    await page.tap('#sound-details > summary');
    await page.waitForSelector('#sound-details[open] #pause-sound');
    assert.equal(await page.locator('#controls-guide').isVisible(), false);
    assert.equal(await details.count(), 1);
    assert.equal(await page.locator('#move-list').isVisible(), false);
    await page.tap('#resume');
    await focused('canvas');
    await menu.tap();
    assert.equal(await details.count(), 0, 'reopening the menu starts collapsed');
    await page.tap('#resume');
    await focused('canvas');
    const cdp = await page.context().newCDPSession(page);
    const box = await menu.boundingBox();
    const inside = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    for (const cancel of [true, false]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [inside] });
        if (!cancel)
            await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: inside.x - 90, y: inside.y }],
            });
        await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
        assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    }
    for (const viewport of [
        { width: 568, height: 320 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        await practice();
        assert.ok(await page.locator('#cue').isHidden(), 're-entering practice must not repeat the bag prompt');
        // Measure initial cue placement in a new browser profile at each size.
        const fresh = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
        await fresh.goto(process.env.SITE || pathToFileURL('portable.html').href);
        await fresh.tap('#practice-start');
        await fresh.waitForFunction(
            () => {
                const cue = document.querySelector('#cue');
                if (!cue.dataset.placement || cue.hidden || getComputedStyle(cue).visibility === 'hidden') return false;
                const r = cue.getBoundingClientRect();
                const controls = document.querySelectorAll(
                    'header > *, #match-hud, #result, #show, #push, #heavy, #touch > *, footer',
                );
                return (
                    r.left >= 0 &&
                    r.top >= 0 &&
                    r.right <= innerWidth &&
                    r.bottom <= innerHeight &&
                    Array.from(controls).every((el) => {
                        const b = el.getBoundingClientRect();
                        return (
                            !b.width ||
                            !b.height ||
                            b.right <= r.left ||
                            b.left >= r.right ||
                            b.bottom <= r.top ||
                            b.top >= r.bottom
                        );
                    })
                );
            },
            null,
            { timeout: 4000 },
        );
        await fresh.close();
        const pad = await page.locator('#stick').boundingBox();
        const point = { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 45 }] });
        await page.waitForFunction(() => document.querySelector('#stick').style.getPropertyValue('--dx') === '1');
        const knob = await page.locator('#stick i').boundingBox();
        assert.ok(knob.x > pad.x + (pad.width - knob.width) / 2 && knob.x + knob.width <= pad.x + pad.width - 2);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const target = { x: 250, y: 416, id: 2 };
    const canvas = page.locator('#arena');
    assert.equal(await page.locator('#attack-heavy').count(), 0);
    assert.equal(await canvas.getAttribute('data-last-id'), '0', 'stick motion must not start an attack');
    // Full deflection during the travel test moves the fighter away from the
    // starting stance on a slow renderer. Start the aim checks at the same range.
    await practice();
    await page.waitForSelector('canvas[data-last-id="0"][data-x]');
    // Send cancellation in the same input burst, not after a slow GPU round trip.
    await holdPresentation(page);
    try {
        await canvas.evaluate((c) => {
            window.touchTrace = [];
            for (const name of ['pointerdown', 'pointercancel', 'pointerup', 'pointermove'])
                c.addEventListener(name, (e) =>
                    window.touchTrace.push([name, e.timeStamp, performance.now(), e.pointerId, e.clientX, e.clientY]),
                );
        });
        await Promise.all([touch('touchStart', target), touch('touchCancel')]);
        await page.waitForTimeout(310);
        const trace = await page.evaluate(() => window.touchTrace);
        assert.deepEqual(
            trace.map((e) => e[0]),
            ['pointerdown', 'pointercancel'],
        );
        assert.ok(trace[1][2] - trace[0][2] < 220, JSON.stringify(trace));
        assert.equal(await canvas.getAttribute('data-last-id'), '0', JSON.stringify(trace));
        // Keep the real simulation and input clock running throughout this gesture.
        // This isolates the 220 ms timer from the headless GPU submission queue.
        const pad = await page.locator('#stick').boundingBox();
        const stick = { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2, id: 1 };
        await touch('touchStart', stick);
        await touch('touchStart', stick, { ...target, x: 100 });
        await touch('touchMove', stick, target);
        await page.waitForFunction(() => document.querySelector('canvas').dataset.lastId === '1', null, {
            polling: 20,
            timeout: 4000,
        });
        assert.equal(await canvas.getAttribute('data-last-kind'), 'heavy');
        await page.waitForTimeout(300);
        await touch('touchEnd');
        await page.waitForTimeout(450);
        assert.equal(await canvas.getAttribute('data-last-id'), '1', 'a hold fires just once, with no release kick');
        assert.equal(await page.locator('#hits').textContent(), '01', 'the hold follows the finger onto the bag');
    } catch (error) {
        console.error(
            await canvas.evaluate((c) => ({
                data: { ...c.dataset },
                trace: window.touchTrace,
                ring: document.querySelector('#charge').hidden,
            })),
        );
        throw error;
    } finally {
        await page.evaluate(() => window.resumeRender());
    }
    await practice();
    await page.waitForSelector('canvas[data-last-id="0"]');
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForSelector('canvas[data-last-id="1"][data-last-kind="light"]', { timeout: 4000 });
    await menu.tap();
    await page.tap('#pause-home');
    await page.tap('#match-start');
    await page.waitForSelector('#cue[data-placement]:visible');
    assert.equal(await page.innerText('#cue'), '상대를 눌러요');
    assert.ok(await page.locator('#touch > span').isHidden(), 'touch controls already shown in portrait practice');
    await menu.tap();
    await page.tap('#pause-home');
    await page.tap('#match-start');
    await focused('canvas');
    assert.ok(await page.locator('#cue').isHidden());
    await menu.tap();
    const seen = await page.evaluate(() => localStorage.getItem('bloom-taekwondo/hints'));
    await page.tap('#controls-details > summary');
    await page.waitForSelector('#controls-guide');
    await page.tap('#resume');
    await menu.tap();
    assert.equal(await details.count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('bloom-taekwondo/hints')), seen);
    await page.tap('#resume');
    await page.reload();
    await focused('canvas');
    assert.ok(await page.locator('#cue').isHidden());
    assert.ok(await page.locator('#touch > span').isHidden());
    await practice();
    assert.ok(await page.locator('#cue').isHidden());
    assert.ok(await page.locator('#next-moves').isHidden());
    assert.ok(await page.locator('#open-guide').isVisible());
    console.log('Touch cancel, stick + sustained hold, release and tap passed.');
    console.log('Stable matchmaking layout, pause/resume focus and touch stick bounds passed.');
} finally {
    await browser.close();
}
