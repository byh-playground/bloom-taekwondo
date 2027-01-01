import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.cwd();
const shot = (page, name) => page.screenshot({ path: join(tmpdir(), `judo-aim-${name}.png`) });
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
await page.goto(`http://localhost:${port}/judo.html`);
await page.waitForFunction(() => globalThis.__judo, null, { timeout: 20000 });
await page.waitForTimeout(600);
await shot(page, '1-start');
// Walk toward opponent (D = +x) until grip, then turn while aiming.
await page.keyboard.down('KeyD');
await page.waitForFunction(() => globalThis.__judo.match.gripped, null, { timeout: 8000 });
await page.keyboard.up('KeyD');
await page.waitForTimeout(400);
await shot(page, '2-grip');
await page.mouse.move(640, 420);
await page.mouse.down({ button: 'right' });
await page.keyboard.down('Space');
await page.keyboard.down('KeyA');
await page.waitForTimeout(450);
const turning = await page.evaluate(() => globalThis.__judo.command());
assert.ok(turning.turn && turning.aim.right && turning.move.x < 0);
await shot(page, 'turn');
await page.keyboard.up('Space');
await page.keyboard.up('KeyA');
assert.equal(await page.evaluate(() => globalThis.__judo.command().turn), false);
await shot(page, '3-lift');
for (let i = 0; i < 6; i++) {
    await page.mouse.move(640 + (i % 2 ? -260 : 260), 520, { steps: 4 });
    await page.waitForTimeout(120);
}
await shot(page, '4-swing');
await page.mouse.up({ button: 'right' });
await page.waitForTimeout(900);
await shot(page, '5-after');
const state = await page.evaluate(() => {
    const m = globalThis.__judo.match;
    return {
        gripped: m.gripped,
        pHip: m.player.hipHeight(),
        oHip: m.opponent.hipHeight(),
        pFalls: m.player.falls,
        oFalls: m.opponent.falls,
        dist: m.player.root.distanceTo(m.opponent.root),
    };
});
console.log(JSON.stringify(state));
// Use physics time so slower WebGL renderers also get a full lift and release.
async function sample(side, seconds) {
    const until = (await page.evaluate(() => globalThis.__judo.match.time)) + seconds;
    await page.waitForFunction((t) => globalThis.__judo.match.time >= t, until);
    return page.evaluate((side) => {
        const { match, command } = globalThis.__judo;
        const { aim, lift } = command();
        return { aim: aim[side], lift, height: match.player.footPosition(side).y };
    }, side);
}

for (const button of ['left', 'right']) {
    await page.keyboard.press('KeyR');
    await page.mouse.move(545, 532);
    await page.mouse.down({ button });
    const low = await sample(button, 0.3);
    assert.deepEqual(low.lift, { left: button === 'left', right: button === 'right' });
    await page.mouse.move(565, 375, { steps: 5 });
    const high = await sample(button, 0.3);
    const held = await sample(button, 0.2);
    console.log(button, { low, high, held });
    assert.ok(high.aim.y > low.aim.y + 0.3, 'drag upward should raise the target');
    assert.ok(high.height > low.height + 0.15, 'the physical foot should follow the cursor');
    assert.ok(held.height > low.height + 0.15, 'stopping the cursor should keep the foot raised');
    await shot(page, `hold-${button}`);
    await page.mouse.up({ button });
    const planted = await sample(button, 0.4);
    assert.equal(planted.aim, null);
    assert.equal(planted.lift[button], false);
    assert.ok(planted.height < held.height - 0.1, 'release should lower the foot');
}

await page.keyboard.down('Space');
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
assert.equal(await page.evaluate(() => globalThis.__judo.command().turn), false);
await page.keyboard.up('Space');

// Mobile viewport + touch buttons.
const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});
await mobile.goto(`http://localhost:${port}/judo.html`);
await mobile.waitForFunction(() => globalThis.__judo, null, { timeout: 20000 });
await mobile.waitForTimeout(800);
await shot(mobile, '6-mobile');
const touch = await mobile.context().newCDPSession(mobile);
const box = await mobile.locator('#foot-right').boundingBox();
const x = box.x + box.width / 2;
const y = box.y + box.height / 2;
await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
const start = await mobile.evaluate(() => globalThis.__judo.command().aim.right);
await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 100 }] });
const dragged = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(dragged.lift.right && !dragged.lift.left);
assert.ok(dragged.aim.right.y > start.y + 0.15, 'dragging outside the button should raise the target');
await shot(mobile, 'mobile-drag');
await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
assert.equal(await mobile.evaluate(() => globalThis.__judo.command().aim.right), null);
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
await shot(mobile, 'turn-drag');
await sendTouch('touchCancel');
const cancelled = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(!cancelled.turn && !cancelled.aim.right && cancelled.move.x === 0);
await browser.close();
server.close();
console.log('done');
