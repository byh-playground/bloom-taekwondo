// Live smoke: two independent browser contexts use the actual public matcher, signaling and WebRTC.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const site = 'https://byh-playground.github.io/bloom-taekwondo/';
const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
    ],
});
try {
    const errors = [];
    const pages = await Promise.all(
        [false, true].map(async (mobile) => {
            const c = await browser.newContext({
                hasTouch: mobile,
                viewport: mobile ? { width: 390, height: 844 } : { width: 1000, height: 700 },
            });
            if (process.env.CANDIDATE)
                await c.route(site + '**', async (r) => {
                    const p = new URL(r.request().url()).pathname.slice('/bloom-taekwondo/'.length) || 'index.html';
                    if (p !== 'index.html' && !/^gamekit-app\/[\w.-]+\.js$/.test(p)) {
                        await r.continue();
                        return;
                    }
                    await r.fulfill({
                        contentType: p.endsWith('.js') ? 'application/javascript' : 'text/html',
                        body: await readFile('site/' + p),
                    });
                });
            await c.addInitScript(
                ({ delay }) => {
                    if (delay > 0) {
                        const send = RTCDataChannel.prototype.send;
                        RTCDataChannel.prototype.send = function (data) {
                            const bytes =
                                data instanceof ArrayBuffer
                                    ? data.slice(0)
                                    : ArrayBuffer.isView(data)
                                      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
                                      : data;
                            setTimeout(() => {
                                if (this.readyState === 'open') send.call(this, bytes);
                            }, delay);
                        };
                    }
                    const Native = window.RTCPeerConnection;
                    window.__duelPeers = [];
                    window.RTCPeerConnection = class extends Native {
                        constructor(...args) {
                            super(...args);
                            window.__duelPeers.push(this);
                        }
                    };
                },
                { delay: Number(process.env.DUEL_ONEWAY_MS ?? 0) },
            );
            const p = await c.newPage();
            p.on('pageerror', (e) => {
                errors.push(e.message);
                console.log('page-error', e.message);
            });
            p.on('console', (m) => {
                if (m.type() === 'error') console.log('console', m.text().slice(0, 200));
            });
            await p.goto(site);
            await p.waitForSelector('#online-start:not([disabled])');
            return p;
        }),
    );
    const [desktop, touch] = pages;
    await desktop.locator('#online-start').click();
    await desktop.waitForFunction(() => !document.querySelector('#online-cancel').hidden);
    await desktop.locator('#online-cancel').click();
    assert.equal(await desktop.locator('#online-start').isEnabled(), true);
    await Promise.all([desktop.locator('#online-start').click(), touch.locator('#online-start').tap()]);
    try {
        await Promise.all(
            pages.map((p) =>
                p.waitForSelector('body[data-seat] canvas[data-match-phase="fighting"]', { timeout: 90000 }),
            ),
        );
    } catch (e) {
        console.log(
            'connection status',
            await Promise.all(pages.map((p) => p.locator('#online-status').textContent())),
        );
        throw e;
    }
    const snap = (p) => p.locator('canvas').evaluate((c) => ({ ...c.dataset }));
    const seats = await Promise.all(pages.map((p) => p.locator('body').getAttribute('data-seat')));
    assert.deepEqual([...seats].sort(), ['blue', 'red']);
    const strike = async (p, isTouch) => {
        const s = await snap(p);
        const x = +s.opponentX,
            y = +s.opponentY;
        if (isTouch) await p.touchscreen.tap(x, y);
        else await p.mouse.click(x, y);
    };
    const firstSend = performance.now();
    await strike(desktop, false);
    await desktop.waitForFunction(() => +document.querySelector('canvas').dataset.phase > 0);
    const desktopMotion = performance.now() - firstSend;
    await desktop.waitForFunction(() => +document.querySelector('canvas').dataset.opponentHealth < 100);
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.playerHealth < 100);
    const firstReceipt = performance.now() - firstSend;
    await touch.waitForTimeout(2000);
    const secondSend = performance.now();
    await strike(touch, true);
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.phase > 0);
    const touchMotion = performance.now() - secondSend;
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.opponentHealth < 100);
    await desktop.waitForFunction(() => +document.querySelector('canvas').dataset.playerHealth < 100);
    const secondReceipt = performance.now() - secondSend;
    console.log(
        'click to score visible on both pages, includes kick, render, polling and Playwright (ms):',
        firstReceipt,
        secondReceipt,
    );
    console.log('press-to-local-animation-visible (includes Playwright)', { desktopMotion, touchMotion });
    const metrics = await desktop.evaluate(async () => {
        const pc = window.__duelPeers.find((p) => p.connectionState === 'connected');
        if (!pc) return null;
        const stats = await pc.getStats();
        const transport = [...stats.values()].find((s) => s.type === 'transport' && s.selectedCandidatePairId);
        const pair = transport && stats.get(transport.selectedCandidatePairId);
        return pair
            ? {
                  rttMs: pair.currentRoundTripTime * 1000,
                  local: stats.get(pair.localCandidateId)?.candidateType,
                  remote: stats.get(pair.remoteCandidateId)?.candidateType,
              }
            : null;
    });
    console.log('ICE', metrics);
    const scored = await Promise.all(pages.map(snap));
    console.log(
        'paired seats and score',
        seats,
        scored.map((s) => [s.playerHealth, s.opponentHealth, s.lastId, s.netTick, s.netConfirmed, s.netRollbacks]),
    );
    assert.equal(scored[0].playerHealth, scored[1].opponentHealth);
    assert.equal(scored[1].playerHealth, scored[0].opponentHealth);
    const x0 = +scored[0].x,
        z0 = +scored[1].z;
    await desktop.keyboard.down('KeyA');
    await desktop.waitForTimeout(300);
    await desktop.keyboard.up('KeyA');
    await touch.waitForFunction(
        (x) => Math.abs(+document.querySelector('canvas').dataset.opponentRootX - x) > 0.04,
        x0,
    );
    const pad = await touch.locator('#stick').boundingBox();
    assert.ok(pad);
    const cdp = await touch.context().newCDPSession(touch);
    const x = pad.x + pad.width / 2,
        y = pad.y + pad.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + pad.height * 0.3 }] });
    await touch.waitForTimeout(350);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await desktop.waitForFunction(
        (z) => Math.abs(+document.querySelector('canvas').dataset.opponentRootZ - z) > 0.04,
        z0,
    );
    console.log('desktop movement / touch stick seen by opponent');
    await Promise.all(pages.map((p) => p.waitForSelector('canvas[data-match-phase="result"]', { timeout: 65000 })));
    const results = await Promise.all(pages.map(snap));
    assert.equal(results[0].matchReason, results[1].matchReason);
    assert.equal(results[0].winner, { player: 'opponent', opponent: 'player', draw: 'draw' }[results[1].winner]);
    assert.equal(results[0].lastId, scored[0].lastId);
    assert.equal(results[1].lastId, scored[1].lastId);
    console.log(
        'final',
        results.map((s) => [s.winner, s.matchReason, s.lastId]),
    );
    await desktop.locator('#restart-match').click();
    await touch.locator('#restart-match').tap();
    await Promise.all(
        pages.map((p) => p.waitForSelector('body[data-seat] canvas[data-match-phase="fighting"]', { timeout: 90000 })),
    );
    await touch.close();
    await desktop.waitForFunction(() => document.body.dataset.screen === 'main', { timeout: 30000 });
    assert.equal(await desktop.locator('#online-start').isEnabled(), true);
    assert.deepEqual(errors, []);
    console.log('cancel/rematch/disconnect passed');
} finally {
    await browser.close();
}
