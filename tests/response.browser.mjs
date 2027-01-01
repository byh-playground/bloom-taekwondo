import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { peerPage, site } from './online-fixture.mjs';
import { signal, delayNetwork } from './duel-network.mjs';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [
        '--enable-unsafe-swiftshader',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
    ],
});
// The application sends real input. Observe both local prediction and the first
// subsequent animation callback. Do not substitute a local pointer highlight.
const measure = process.argv.includes('--measure');
function observe(measure) {
    window.results = [];
    window.route = [];
    const create = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
        window.route.push(args[0]);
        return create.apply(this, args);
    };
    window.damage = [];
    const Base = Worker;
    window.Worker = class extends Base {
        postMessage(data, ...args) {
            if (
                (data.type === 'blade' && data.value.kind === 'light') ||
                (data.command?.type === 'online-input' && data.command.command?.attack)
            ) {
                window.pending = { start: measure ? performance.now() : null, prior: window.attackId };
                window.results.push(window.pending);
            }
            if (data.channel || data.command?.channel) window.route.push('transfer');
            try {
                return super.postMessage(data, ...args);
            } catch (e) {
                window.route.push(e.message);
                throw e;
            }
        }
        constructor(...args) {
            super(...args);
            this.addEventListener('message', ({ data }) => {
                if (data.event?.type === 'duel-confirmed') {
                    const { confirmed, stable } = data.event;
                    const { playerHealth: a, opponentHealth: b } = stable.match;
                    const last = window.damage.at(-1);
                    if ((a < 200 || b < 200) && (!last || last[1] !== a || last[2] !== b))
                        window.damage.push([confirmed, a, b]);
                }
                const frame = data.local ?? data.event?.metadata;
                if (!frame?.net) return;
                window.net = frame.net;
                const self = document.body.dataset.seat === 'red' ? frame.opponent : frame;
                window.attackId = self.predictedId;
                if (
                    window.pending &&
                    (!measure || frame.net.posted >= performance.timeOrigin + window.pending.start) &&
                    self.phase &&
                    (data.local || self.predictedId !== window.pending.prior)
                ) {
                    const row = window.pending;
                    window.pending = null;
                    row.received = true;
                    if (!measure) return;
                    row.ms = performance.now() - row.start;
                    row.toWorkerPose = frame.net.posted - performance.timeOrigin - row.start;
                    row.delivery = row.ms - row.toWorkerPose;
                    requestAnimationFrame(() => {
                        row.raf = performance.now() - row.start;
                    });
                }
            });
        }
    };
}
async function match(game, rtt) {
    const errors = [],
        pages = [];
    const both = (f) => Promise.all(pages.map(f));
    const sword = game === 'sword';
    try {
        for (let i = 0; i < 2; i++) {
            const page = await peerPage(browser, false, signal, errors);
            pages.push(page);
            page.setDefaultTimeout(60000);
            await page.setViewportSize({ width: 600, height: 340 });
            await page.addInitScript(delayNetwork, rtt);
            await page.addInitScript(observe, measure);
            if (sword)
                await page.route(site + 'sword/', (route) =>
                    route.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
                );
            await page.goto(site + (sword ? 'sword/' : ''));
            if (sword) await page.waitForSelector('#match-start:enabled');
            await page.click(sword ? '#online' : '#online-start');
            if (sword) await page.getByRole('button', { name: '공개 매칭', exact: true }).click();
            else await page.click('#online-sparring');
        }
        await both((p) =>
            p.waitForFunction(
                () =>
                    window.connectedPeer() >= 0 &&
                    window.net?.confirmed >= 25 &&
                    (document.body.dataset.mode || document.querySelector('#arena')?.dataset.matchPhase === 'fighting'),
            ),
        );
        const graphics = (page) =>
            page.evaluate(() => {
                const canvas = document.querySelector('#arena, #view');
                const gl = canvas.getContext('webgl2');
                const ext = gl?.getExtension('WEBGL_debug_renderer_info');
                const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unidentified';
                return {
                    renderer,
                    software: /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(renderer),
                    width: canvas.width,
                    height: canvas.height,
                    webgl: !!gl && !gl.isContextLost(),
                    overlay: !!document.querySelector('[data-fallback=online]'),
                };
            });
        const initial = await both(graphics);
        // The opening kicks can miss. Keep both seats active until confirmed
        // contact, leaving the fixed sample count for the separate benchmark.
        for (let i = 0; i < (measure || !sword ? 20 : 3); i++) {
            await both((p) => p.mouse.click(sword ? 560 : 423, 165));
            await pages[0].waitForTimeout(820 + (i % 4) * 17);
            if (!measure && !sword && i >= 2) {
                const hit = await both((p) =>
                    p.evaluate(() => window.damage.length && window.results.some((r) => r.received)),
                );
                if (hit.every(Boolean)) break;
            }
        }
        for (const p of pages) {
            const display = await graphics(p);
            assert.deepEqual(display, initial[pages.indexOf(p)]);
            assert.ok(display.webgl && !display.overlay);
            const result = await p.evaluate(() => ({
                role: document.body.dataset.seat || document.body.dataset.mode,
                net: window.net,
                rows: window.results,
                route: window.route,
                fallback: !!document.querySelector('[data-fallback=online]'),
            }));
            assert.ok(
                result.rows.some((row) => row.received),
                'Each seat must start an attack',
            );
            routes.push(result.net.direct && result.net.simulationPackets > 0);
            if (!measure) {
                console.log('RENDER', game, rtt, result.role, JSON.stringify(display));
                continue;
            }
            const stats = (key) => {
                const v = result.rows
                    .map((r) => r[key])
                    .filter(Number.isFinite)
                    .sort((a, b) => a - b);
                return [v.length, ...[0.5, 0.95, 0.99].map((q) => Math.round(v[Math.ceil(q * v.length) - 1]))];
            };
            console.log(
                'RESPONSE',
                game,
                rtt,
                result.role,
                JSON.stringify({
                    display,
                    prediction: stats('ms'),
                    toWorkerPose: stats('toWorkerPose'),
                    delivery: stats('delivery'),
                    raf: stats('raf'),
                    sent: result.rows.length,
                    route: result.route,
                    fallback: result.fallback,
                    net: result.net,
                }),
            );
            assert.ok(stats('ms')[0] > 0);
        }
        if (!sword) {
            const attacker = pages[rtt === 50 || rtt === 200 ? 1 : 0];
            const until = Date.now() + 16000;
            let moving = '',
                last = -1;
            try {
                while (Date.now() < until) {
                    const f = await attacker.locator('#arena').evaluate((c) => ({ ...c.dataset }));
                    if (await attacker.evaluate(() => window.damage.length)) break;
                    const dx = f.opponentRootX - f.x,
                        dz = f.opponentRootZ - f.z;
                    const ready = !+f.phase && !f.recovery && !f.opponentRecovery && f.simulationClock - last > 0.65;
                    const step = ready && Math.hypot(dx, dz) > 1.25;
                    const key = step ? (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'd' : 'a') : dz > 0 ? 's' : 'w') : '';
                    if (moving !== key) {
                        if (moving) await attacker.keyboard.up(moving);
                        if (key) await attacker.keyboard.down(key);
                        moving = key;
                    }
                    if (ready && !step) {
                        last = +f.simulationClock;
                        await attacker.mouse.click(+f.opponentX, +f.opponentY, { button: 'right' });
                    }
                    await attacker.waitForTimeout(55);
                }
            } finally {
                if (moving) await attacker.keyboard.up(moving);
            }
            await both((p) => p.waitForFunction(() => window.damage.length > 0, null, { timeout: 4500 }));
            const damage = await both((p) => p.evaluate(() => window.damage[0]));
            console.log('CONTACT', rtt, JSON.stringify(damage));
            assert.deepEqual(damage[0], damage[1]);
        }
        assert.deepEqual(errors, []);
    } finally {
        await both((p) => p.context().close());
    }
}
const routes = [];
try {
    for (const game of ['sword', 'tkd']) for (const rtt of [0, 50, 100, 200]) await match(game, rtt);
    assert.ok(routes.every(Boolean), 'Worker channel must be active in Chromium');
} finally {
    await browser.close();
}
