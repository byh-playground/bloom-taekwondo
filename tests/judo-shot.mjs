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
            if (!clock) clock = 0.001; // Keep fixed substeps above rounding boundaries.
            clock += (ticks * 1000) / 120;
            for (const callback of callbacks) callback(clock);
        };
    });
    await view.goto(`http://localhost:${port}/judo.html`);
    await view.waitForFunction(() => globalThis.__judo, null, { polling: 50, timeout: 20000 });
}
function input(view) {
    return view.evaluate(() => globalThis.__judo.command());
}
const errors = [];
async function exercise(width, height, mobile) {
    const view = mobile ? await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true }) : page;
    view.on('pageerror', (e) => errors.push(e.message));
    await openMatch(view);
    const tick = async (n) =>
        view.evaluate((n) => {
            for (let i = 0; i < n; i++) window.frameStep();
        }, n);
    const stage = () => view.evaluate(() => globalThis.__judo.lesson.stage);
    const point = (key) => view.evaluate((key) => globalThis.__judo.gestures.point(key), key);
    const touch = await view.context().newCDPSession(view);
    const send = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    const start = async (p, button = 'left') => {
        if (mobile) return send('touchStart', p);
        await view.mouse.move(p.x, p.y);
        await view.mouse.down({ button });
    };
    const move = async (x, y) => (mobile ? send('touchMove', { x, y }) : view.mouse.move(x, y));
    const end = async (button = 'left') => (mobile ? send('touchEnd') : view.mouse.up({ button }));
    async function pad(selector) {
        const b = await view.locator(selector).boundingBox();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }
    await tick(10);
    await shot(view, 'after' + width);
    assert.equal(await stage(), 0);
    if (mobile) {
        const p = await pad('#stick');
        await start(p);
        await move(p.x + 65, p.y);
    } else await view.keyboard.down('d');
    await tick(21);
    if (mobile) await end();
    else await view.keyboard.up('d');
    await tick(17);
    assert.equal(await stage(), 1);
    await shot(view, 'grip' + width);
    let p = await point('chest');
    await start(p);
    await move(p.x - 120, p.y);
    await tick(7);
    assert.equal(await stage(), 2);
    await end();
    await tick(15);
    await shot(view, 'legs' + width);
    p = await point('inside');
    await start(p, 'right');
    await tick(18);
    await shot(view, 'inside-hook' + width);
    assert.equal(await stage(), 3);
    assert.ok(await view.evaluate(() => globalThis.__judo.gestures.leg.hook.inside));
    assert.equal(await view.evaluate(() => globalThis.__judo.match.opponent.falls), 0);
    if (mobile) {
        const stick = await pad('#stick');
        await send('touchStart', { ...p, id: 0 }, { ...stick, id: 1 });
        await send('touchMove', { ...p, id: 0 }, { ...stick, x: stick.x + 70, id: 1 });
    } else await view.keyboard.down('d');
    await tick(18);
    await shot(view, 'push' + width);
    if (mobile) await send('touchEnd', { ...p, id: 0 });
    else await view.keyboard.up('d');
    await tick(1);
    await end('right');
    await tick(38);
    console.log(
        width,
        await stage(),
        await view.evaluate(() => [globalThis.__judo.match.time, globalThis.__judo.match.opponent.falls]),
    );
    assert.deepEqual((await input(view)).aim, {});
    await shot(view, 'fall' + width);
    assert.equal(await stage(), 4);
    assert.ok(await view.evaluate(() => globalThis.__judo.match.opponent.falls > 0));
    await view.locator('#lesson').click({ force: true });
    await tick(1);
    assert.equal(await stage(), null);
    await view.reload();
    await view.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
    await tick(3);
    assert.equal(await stage(), null);
    await view.locator('#lesson').click({ force: true });
    await tick(1);
    assert.equal(await stage(), 0);
    await view.locator('#lesson').click({ force: true });
    await tick(1);
    assert.equal(await stage(), null);
    return view;
}
async function shoulderThrow() {
    await page.reload();
    await page.waitForFunction(() => globalThis.__judo, null, { polling: 50 });
    await page.evaluate(() => window.frameStep(0.00012));
    const advance = (ticks) =>
        page.evaluate((ticks) => {
            for (let i = 0; i < ticks; i += 4) window.frameStep(4);
        }, ticks);
    await page.keyboard.down('d');
    await advance(100);
    await page.keyboard.up('d');
    const start = await page.evaluate(() => globalThis.__judo.match.player.root.x);
    await page.keyboard.down('Space');
    await advance(64);
    const p = await page.evaluate(() => globalThis.__judo.gestures.point('chest'));
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x - 110, p.y);
    const over = await page.evaluate(() => {
        let height = 0,
            crossed = false;
        for (let i = 0; i < 17; i++) {
            window.frameStep(4);
            const { match: m, command } = globalThis.__judo;
            if (m.hooked || command().kick || command().hook) throw Error('unexpected leg action');
            const b = m.opponent;
            height = Math.max(height, Math.min(b.footPosition('left').y, b.footPosition('right').y));
            if (b.hipHeight() > m.player.hipHeight() + 0.14 && b.root.distanceTo(m.player.root) < 0.46) crossed = true;
        }
        return { height, crossed };
    });
    await page.mouse.up();
    await advance(4);
    await page.keyboard.up('Space');
    await advance(92);
    const finish = await page.evaluate(() => {
        const m = globalThis.__judo.match;
        return [m.player.falls, m.opponent.falls, m.opponent.root.x, m.player.root.x];
    });
    console.log('Shoulder entry', start, over, finish);
    assert.ok(over.crossed && over.height > 0.35);
    assert.deepEqual(finish.slice(0, 2), [0, 1]);
    assert.ok(finish[2] < Math.min(start, finish[3]) - 0.3);
}
async function freeThrow() {
    // A fixed clock only. Both competitors, grip and score use the real match.
    await page.locator('#reset').click({ force: true });
    const advance = (n) =>
        page.evaluate((n) => {
            while (n > 0) {
                const ticks = Math.min(n, 10);
                window.frameStep(ticks);
                n -= ticks;
            }
        }, n);
    await page.keyboard.down('d');
    await advance(104);
    const p = await page.evaluate(() => globalThis.__judo.gestures.point('right'));
    await page.mouse.move(p.x, p.y);
    await page.mouse.down({ button: 'right' });
    await page.keyboard.down('Space');
    await advance(26);
    await page.keyboard.up('d');
    await advance(5);
    await page.mouse.move(p.x, p.y - 110);
    await advance(24);
    await page.keyboard.up('Space');
    await advance(6);
    await page.mouse.up({ button: 'right' });
    await advance(30);
    await shot(page, 'new-throw');
    await advance(55);
    const score = await page.evaluate(() => [
        globalThis.__judo.match.snapshot().ippons,
        globalThis.__judo.match.player.falls,
    ]);
    console.log('AI match', score);
    await shot(page, 'new-ippon');
    assert.deepEqual(score, [1, 0]);
    assert.equal(await page.locator('#toast').innerText(), '한판!');
    await page.keyboard.press('r');
    await advance(5);
    assert.equal(await page.evaluate(() => globalThis.__judo.match.snapshot().ippons), 0);
    await page.mouse.down();
    await page.mouse.move(600, 425);
    await advance(5);
    const pull = (await input(page)).pull;
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(545, 430);
    await advance(5);
    const both = await input(page);
    assert.ok(both.hook && pull.x !== 0);
    assert.ok(Math.hypot(both.pull.x - pull.x, both.pull.z - pull.z) < 1e-9);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await advance(5);
    assert.deepEqual((await input(page)).aim, {});
    assert.equal((await input(page)).pull, null);
    await page.mouse.up({ button: 'right' });
    await page.mouse.up();
}
try {
    await exercise(1280, 800, false);
    await freeThrow();
    await shoulderThrow();
    await exercise(844, 390, true);
    await exercise(390, 844, true);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
    server.close();
}
