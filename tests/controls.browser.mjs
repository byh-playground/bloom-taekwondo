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
    await focused('#online-cancel');
    assert.deepEqual(await page.locator('#online-cancel').boundingBox(), online);
    assert.deepEqual(await page.locator('#match-start').boundingBox(), start);
    await page.tap('#online-cancel');
    await focused('#online-start');
    await page.tap('#practice-start');
    await focused('canvas');
    await page.keyboard.press('Escape');
    await focused('#resume');
    await page.keyboard.press('Escape');
    await focused('canvas');
    await page.tap('#pause');
    await page.tap('#pause-restart');
    await focused('canvas');
    const cdp = await page.context().newCDPSession(page);
    for (const viewport of [
        { width: 568, height: 320 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        await page.tap('#reset');
        await focused('canvas');
        await page.waitForFunction(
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
    const canvas = page.locator('canvas');
    assert.equal(await page.locator('#attack-heavy').count(), 0);
    assert.equal(await canvas.getAttribute('data-last-id'), '0', 'stick motion must not start an attack');
    // Full deflection during the travel test moves the fighter away from the
    // starting stance on a slow renderer. Start the aim checks at the same range.
    await page.tap('#reset');
    await page.waitForSelector('canvas[data-last-id="0"][data-x]');
    await focused('canvas');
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
    await page.tap('#reset');
    await page.waitForSelector('canvas[data-last-id="0"]');
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForSelector('canvas[data-last-id="1"][data-last-kind="light"]', { timeout: 4000 });
    console.log('Touch cancel, stick + sustained hold, release and tap passed.');
    console.log('Stable matchmaking layout, pause/resume focus and touch stick bounds passed.');
} finally {
    await browser.close();
}
