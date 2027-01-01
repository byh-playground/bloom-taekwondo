import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.cwd();
const shot = (page, name) => page.screenshot({ path: join(tmpdir(), `judo-ground-${name}.png`) });
const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
};
const server = createServer(async (req, res) => {
    try {
        const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
        const data = await readFile(path);
        res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
        res.end(data);
    } catch {
        res.writeHead(404);
        res.end();
    }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE', m.text());
});
// Use fixed animation ticks so screenshots and the short kick peak are
// sampled at the same point even on software WebGL.
async function openMatch(view) {
    await view.addInitScript(() => {
        let clock = 0;
        let queue = [];
        performance.now = () => clock;
        window.requestAnimationFrame = (callback) => queue.push(callback);
        window.frameStep = (ticks = 4) => {
            const callbacks = queue;
            queue = [];
            clock += (ticks * 1000) / 120;
            for (const callback of callbacks) callback(clock);
        };
    });
    await view.goto(`http://localhost:${port}/judo.html`);
    await view.waitForFunction(() => globalThis.__judo, null, { polling: 50, timeout: 20000 });
}
function sample(view, frames, side = 'right') {
    return view.evaluate(
        ([frames, side]) => {
            for (let n = 0; n < frames; n++) window.frameStep();
            const { match, command } = globalThis.__judo;
            const { aim, turn, move, kick } = command();
            return { aim: aim[side], turn, move, kick, foot: match.player.footPosition(side), grip: match.gripped };
        },
        [frames, side],
    );
}
// Reproduce the entry with browser input alone. Stop the test clock
// between gestures so the result is independent of WebGL throughput.
await openMatch(page);
async function advance(ticks) {
    return page.evaluate((n) => {
        while (n > 0) {
            const count = Math.min(12, n);
            window.frameStep(count);
            n -= count;
        }
        return Math.round(globalThis.__judo.match.time * 120);
    }, ticks);
}
await page.keyboard.down('KeyD');
await advance(56);
await page.keyboard.up('KeyD');
await advance(40);
await page.keyboard.down('KeyS');
await advance(29);
await page.keyboard.up('KeyS');
await page.keyboard.down('Space');
await page.keyboard.down('KeyD');
assert.equal(await advance(20), 145);
await page.mouse.move(657, 547);
await page.mouse.down({ button: 'right' });
console.log('placement', await page.evaluate(() => globalThis.__judo.command().aim.right));
await advance(26);
await page.mouse.up({ button: 'right' });
await advance(4);
await page.keyboard.up('KeyD');
await page.keyboard.down('KeyS');
await advance(40);
await shot(page, 'ippon-air');
await advance(55);
await shot(page, 'ippon-landing');
assert.equal(await page.evaluate(() => globalThis.__judo.match.snapshot().ippons), 1);
assert.equal(await page.locator('#toast').innerText(), '한판!');
await page.keyboard.up('Space');
await page.keyboard.up('KeyS');
await page.keyboard.press('KeyR');
assert.equal(await page.evaluate(() => globalThis.__judo.match.snapshot().ippons), 0);

await page.keyboard.down('KeyD');
await sample(page, 14);
await page.keyboard.up('KeyD');
const clinch = await sample(page, 16);

assert.ok(clinch.grip, 'a new grip should not inherit the previous throw’s wrist stretch');
await page.mouse.move(635, 520);
await page.mouse.down({ button: 'right' });
await page.keyboard.down('Space');
await page.keyboard.down('KeyA');
const turning = await sample(page, 15);
assert.ok(turning.turn && turning.aim && turning.move.x < 0);
await shot(page, 'turn');
await page.keyboard.up('Space');
await page.keyboard.up('KeyA');
await page.mouse.up({ button: 'right' });
assert.equal((await sample(page, 1)).turn, false);
for (const button of ['left', 'right']) {
    await page.keyboard.press('KeyR');
    await sample(page, 18);
    await page.mouse.move(545, 532);
    await page.mouse.down({ button });
    const near = await sample(page, 9, button);
    await page.mouse.move(565, 375, { steps: 4 });
    const far = await sample(page, 10, button);
    await shot(page, 'place-' + button);
    const held = await sample(page, 5, button);
    assert.deepEqual(held.aim, far.aim, 'camera movement must not change the mat point');
    assert.equal(far.aim.y, 0);
    assert.ok(far.aim.z < near.aim.z - 0.1, 'dragging up moves across the mat');
    assert.ok(held.foot.y < 0.27, 'placement stays low');
    await page.mouse.up({ button });
    assert.equal((await sample(page, 0, button)).kick, button);
    const high = await sample(page, 7, button);
    await shot(page, 'kick-' + button);
    const down = await sample(page, 17, button);
    console.log(button, 'placement, peak, landing', held.foot.y, high.foot.y, down.foot.y);
    assert.ok(Math.abs(held.foot.z - held.aim.z) < 0.18, 'the foot must travel across the mat');
    assert.equal(high.aim, null);
    assert.equal(high.kick, null);
    assert.ok(high.foot.y > held.foot.y + 0.3);
    assert.ok(down.foot.y < high.foot.y - 0.25);
}
await page.keyboard.down('Space');
await page.mouse.down();
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
await page.mouse.up();
const blurred = await sample(page, 0, 'left');
assert.ok(!blurred.turn && !blurred.aim && !blurred.kick);
await page.keyboard.up('Space');

// Mobile viewport + touch buttons.
const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});
await openMatch(mobile);
await sample(mobile, 18);
await shot(mobile, '6-mobile');
const touch = await mobile.context().newCDPSession(mobile);
const box = await mobile.locator('#foot-right').boundingBox();
const x = box.x + box.width / 2;
const y = box.y + box.height / 2;
await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
const start = await mobile.evaluate(() => globalThis.__judo.command().aim.right);
await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 100 }] });
const dragged = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(dragged.aim.right && !dragged.aim.left);
assert.ok(dragged.aim.right.z < start.z - 0.1);
assert.equal(dragged.aim.right.y, 0);
const low = await sample(mobile, 9);
await shot(mobile, 'mobile-drag');
await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
const lifted = await sample(mobile, 7);
assert.equal(lifted.aim, null);
assert.ok(lifted.foot.y > low.foot.y + 0.3);
await shot(mobile, 'release');
await sample(mobile, 17);
// Two thumbs can turn, move and aim together. Cancelling must not leave
// the player turning, walking or balancing on one leg.
const pad = await mobile.locator('#turn').boundingBox();
const turn = { id: 1, x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 };
const foot = { id: 2, x, y };
const sendTouch = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
await sendTouch('touchStart', turn);
assert.equal(await mobile.evaluate(() => globalThis.__judo.command().turn), true);
await sendTouch('touchEnd');
assert.equal(await mobile.evaluate(() => globalThis.__judo.command().turn), false);
await sendTouch('touchStart', turn, foot);
await sendTouch('touchMove', { ...turn, x: turn.x + 50 }, { ...foot, y: y - 100 });
const combined = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(combined.turn && combined.move.x > 0 && combined.aim.right);
await sample(mobile, 10);
await shot(mobile, 'turn-drag');
await sendTouch('touchCancel');
const cancelled = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(!cancelled.kick && !cancelled.turn && !cancelled.aim.right && cancelled.move.x === 0);
await browser.close();
server.close();
console.log('done');
