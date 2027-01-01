import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.cwd();
const shot = (page, name) => page.screenshot({ path: join(tmpdir(), `judo-contact-${name}.png`) });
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
function input(view) {
    return view.evaluate(() => globalThis.__judo.command());
}
function chosen({ aim }) {
    assert.equal(Number(Boolean(aim.left)) + Number(Boolean(aim.right)), 1, 'only one foot should be placed');
    return aim.left ? 'left' : 'right';
}
// Reproduce the entry with browser input alone, including pressing the
// secondary button while the primary button is still held.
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
async function enterThrow() {
    await page.keyboard.down('KeyD');
    assert.equal(await advance(110), 110);
    // Lock the left foot, draw it between the fighters and pivot into the throw.
    await page.mouse.move(709, 490);
    await page.mouse.down();
    await page.mouse.move(688, 531);
    assert.equal(chosen(await input(page)), 'left');
    await page.keyboard.down('Space');
    await advance(26);
    await page.keyboard.up('KeyD');
    await advance(4);
    await page.mouse.down({ button: 'right' });
    assert.equal((await input(page)).kick, 'left');
    await advance(25);
    await page.mouse.up({ button: 'right' });
    await page.mouse.up();
    assert.equal((await input(page)).kick, null, 'releasing both buttons should not kick');
    await page.keyboard.up('Space');
}
await enterThrow();
// A roll after landing can raise the feet again. Only sample the throw.
let air = 0,
    landed = false;
for (let n = 0; n < 20; n++) {
    await advance(6);
    const { clearance, onMat } = await page.evaluate(() => {
        const o = globalThis.__judo.match.opponent;
        return { clearance: Math.min(o.footPosition('left').y, o.footPosition('right').y), onMat: o.onMat };
    });
    landed ||= onMat;
    if (landed) continue;
    if (clearance > 0.45 && air <= 0.45) await shot(page, 'throw-air');
    air = Math.max(air, clearance);
}
await advance(95);
await shot(page, 'throw-landing');
const falls = await page.evaluate(() => {
    const m = globalThis.__judo.match;
    return [m.player.falls, m.opponent.falls];
});
console.log('mouse throw', air, falls);
assert.ok(air > 0.45, 'both feet should visibly clear the mat');
assert.deepEqual(falls, [0, 1]);

// Repeat the same real keyboard and mouse gesture. Only the defender's
// step changes to a diagonal movement at tick 190. The ordinary game
// loop still observes every contact and presents the first back landing.
await page.reload();
await page.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
await page.evaluate(() => {
    const m = globalThis.__judo.match;
    const step = m.step.bind(m);
    const blue = { move: m.player.root.clone().set(-1, 0, -1).normalize().multiplyScalar(1.85), aim: {} };
    let tick = 0;
    m.step = (white) => {
        const snap = step(white, tick >= 190 ? blue : undefined);
        if (snap.ippons && !window.scoringExchange) {
            window.scoringExchange = { tick, impact: snap.impact[1], upright: m.player.upright() };
        }
        tick++;
        return snap;
    };
    window.restoreOpponent = () => {
        m.step = step;
    };
});
await enterThrow();
await advance(134);
const exchange = await page.evaluate(() => {
    window.restoreOpponent();
    return window.scoringExchange;
});
console.log('scoring exchange', exchange);
assert.ok(exchange?.impact > 0 && exchange.upright, 'a controlled back landing must score');
assert.equal(await page.evaluate(() => globalThis.__judo.match.snapshot().ippons), 1);
assert.equal(await page.locator('#toast').innerText(), '한판!');
await shot(page, 'ippon-exchange');
await page.keyboard.press('KeyR');
assert.equal(await page.evaluate(() => globalThis.__judo.match.snapshot().ippons), 0);

await page.keyboard.down('KeyD');
await sample(page, 14);
await page.keyboard.up('KeyD');
const clinch = await sample(page, 16);

assert.ok(clinch.grip, 'a new grip should not inherit the previous throw’s wrist stretch');
await page.mouse.move(635, 520);
await page.mouse.down();
await page.keyboard.down('Space');
await page.keyboard.down('KeyA');
const turning = await sample(page, 15, chosen(await input(page)));
assert.ok(turning.turn && turning.aim && turning.move.x < 0);
await shot(page, 'turn');
await page.keyboard.up('Space');
await page.keyboard.up('KeyA');
await page.mouse.up();
assert.equal((await sample(page, 1)).turn, false);

// The same primary button can place either foot. A fresh right press
// kicks the placed foot even after letting go and moving the pointer away.
for (const [side, x, y, dy] of [
    ['left', 455, 509, -16],
    ['right', 513, 565, 44],
]) {
    await page.keyboard.press('KeyR');
    await sample(page, 18);
    await page.mouse.move(x, y);
    await page.mouse.down();
    assert.equal(chosen(await input(page)), side);
    const near = await sample(page, 4, side);
    await page.mouse.move(x + 30, y + dy, { steps: 4 });
    const far = await sample(page, 9, side);
    assert.equal(far.aim.y, 0);
    assert.ok((far.aim.z - near.aim.z) * Math.sign(dy) > 0.05, 'drag should move the target along the mat');
    await page.mouse.up();
    await page.mouse.move(640, 530);
    assert.equal((await input(page)).kick, null, 'primary release must not kick');
    const held = await sample(page, 5, side);
    assert.deepEqual(held.aim, far.aim, 'the mat point should stay put');
    assert.ok(held.foot.y < 0.27, 'placement stays low');
    await shot(page, 'place-' + side);
    await page.mouse.down({ button: 'right' });
    assert.equal((await input(page)).kick, side);
    const high = await sample(page, 7, side);
    await shot(page, 'kick-' + side);
    await page.mouse.move(650, 520);
    assert.equal((await input(page)).kick, null, 'held right button must not repeat');
    const down = await sample(page, 17, side);
    await page.mouse.up({ button: 'right' });
    assert.equal((await input(page)).kick, null);
    console.log(side, 'placement, peak, landing', held.foot.y, high.foot.y, down.foot.y);
    assert.ok(Math.abs(held.foot.z - held.aim.z) < 0.18, 'the foot must travel across the mat');
    assert.equal(high.aim, null);
    assert.equal(high.kick, null);
    assert.ok(high.foot.y > held.foot.y + 0.3);
    assert.ok(down.foot.y < high.foot.y - 0.25);
}
await page.keyboard.press('KeyR');
await page.mouse.down({ button: 'right' });
assert.ok(['left', 'right'].includes((await input(page)).kick), 'right click alone should kick');
await sample(page, 1);
await page.mouse.up({ button: 'right' });
assert.equal((await input(page)).kick, null);
await page.keyboard.press('KeyR');
await page.keyboard.down('Space');
await page.mouse.down();
await page.evaluate(() => window.dispatchEvent(new Event('blur')));
await page.mouse.up();
const blurred = await input(page);
assert.ok(!blurred.turn && !blurred.aim.left && !blurred.aim.right && !blurred.kick);
await page.keyboard.up('Space');

// Enter on either side of the same ankle. These are actual canvas drags,
// with no pivot, automatic foot override or secondary mouse input.
for (const [label, y, dy] of [
    ['inside', 535, 65],
    ['outside', 575, -65],
]) {
    await page.reload();
    await page.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
    await page.keyboard.down('KeyD');
    assert.equal(await advance(130), 130);
    await page.mouse.move(760, y);
    await page.mouse.down();
    const beforeDrag = await input(page);
    const leg = chosen(beforeDrag);
    await advance(23);
    await shot(page, label + '-hook');
    for (let i = 1; i <= 5; i++) {
        await page.mouse.move(760 - 19 * i, y + (dy * i) / 5);
        await advance(4);
    }
    const moved = await input(page);
    assert.equal(chosen(moved), leg);
    assert.ok(Math.hypot(moved.aim[leg].x - beforeDrag.aim[leg].x, moved.aim[leg].z - beforeDrag.aim[leg].z) > 0.14);
    assert.equal(moved.kick, null);
    await page.mouse.up();
    await advance(130);
    await page.keyboard.up('KeyD');
    await shot(page, label + '-after');
    const outcome = await page.evaluate(() => {
        const { player, opponent } = globalThis.__judo.match;
        return [player.falls, opponent.falls];
    });
    console.log(label, outcome);
    assert.deepEqual(outcome, [0, 0], 'a low drag against a supported stance is not an automatic knockdown');
}

// Use a fresh camera for a placement beyond the old mat-only limit.
await page.reload();
await page.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
await advance(30);
await page.mouse.move(640, 422);
await page.mouse.down();
const freeSide = chosen(await input(page));
await advance(38);
const raised = await sample(page, 0, freeSide);
const reach = await page.evaluate((side) => {
    const p = globalThis.__judo.match.player;
    const foot = p.footPosition(side);
    return Math.hypot(foot.x - p.root.x, foot.z - p.root.z);
}, freeSide);
assert.ok(raised.foot.y > 0.5 && reach > 0.65 && !raised.kick);
await shot(page, 'raised');
await page.mouse.down({ button: 'right' });
await advance(25);
const peak = await sample(page, 0, freeSide);
assert.ok(peak.foot.y > raised.foot.y + 0.25);
await shot(page, 'upswing');
await page.mouse.up({ button: 'right' });
await page.mouse.up();
// A continuous drag can also lift and lower the same foot without a kick.
await page.reload();
await page.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
await advance(30);
await page.mouse.move(480, 540);
await page.mouse.down();
const dragging = chosen(await input(page));
assert.equal((await input(page)).aim[dragging].y, 0);
await page.mouse.move(760, 540, { steps: 5 });
const extended = (await input(page)).aim[dragging];
assert.ok(extended.y > 0.3, 'a long horizontal reach lifts the ankle');
await page.mouse.move(600, 370, { steps: 5 });
const liftedAim = (await input(page)).aim[dragging];
assert.ok(liftedAim.y > 0.65);
await page.mouse.move(500, 540, { steps: 5 });
assert.equal((await input(page)).aim[dragging].y, 0);
await page.mouse.up();
assert.equal((await input(page)).kick, null);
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
const box = await mobile.locator('#foot-place').boundingBox();
const x = box.x + box.width / 2;
const y = box.y + box.height / 2;
const sendTouch = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
await sendTouch('touchStart', { x, y });
await sendTouch('touchMove', { x, y: y - 70 });
const dragged = await input(mobile);
const side = chosen(dragged);
assert.ok(dragged.aim[side].y > 0.25, 'upward thumb drag should raise the foot');
await sample(mobile, 9, side);
await shot(mobile, 'mobile-drag');
await sendTouch('touchEnd');
assert.equal((await input(mobile)).kick, null);
const low = await sample(mobile, 4, side);
assert.deepEqual(low.aim, dragged.aim[side]);
assert.ok(low.foot.y > 0.2);
const kickBox = await mobile.locator('#foot-kick').boundingBox();
await sendTouch('touchStart', { x: kickBox.x + kickBox.width / 2, y: kickBox.y + kickBox.height / 2 });
assert.equal((await input(mobile)).kick, side);
const lifted = await sample(mobile, 7, side);
assert.equal(lifted.aim, null);
assert.ok(lifted.foot.y > low.foot.y + 0.3);
await shot(mobile, 'mobile-kick');
await sendTouch('touchEnd');
assert.equal((await input(mobile)).kick, null);
await sample(mobile, 17);
// Two thumbs can turn, move and aim together. Cancelling must not leave
// the player turning, walking or balancing on one leg.
const pad = await mobile.locator('#turn').boundingBox();
const turn = { id: 1, x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 };
const foot = { id: 2, x, y };
await sendTouch('touchStart', turn);
assert.equal(await mobile.evaluate(() => globalThis.__judo.command().turn), true);
await sendTouch('touchEnd');
assert.equal(await mobile.evaluate(() => globalThis.__judo.command().turn), false);
await sendTouch('touchStart', turn, foot);
await sendTouch('touchMove', { ...turn, x: turn.x + 50 }, { ...foot, y: y - 100 });
const combined = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(combined.turn && combined.move.x > 0 && chosen(combined));
await sample(mobile, 10);
await shot(mobile, 'turn-drag');
await sendTouch('touchCancel');
const cancelled = await mobile.evaluate(() => globalThis.__judo.command());
assert.ok(!cancelled.kick && !cancelled.turn && !cancelled.aim.right && !cancelled.aim.left && cancelled.move.x === 0);
await browser.close();
server.close();
console.log('done');
