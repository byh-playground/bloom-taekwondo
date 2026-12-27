// Live smoke: two independent browser contexts use the actual public matcher, signaling and WebRTC.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const site = 'https://byh-playground.github.io/bloom-taekwondo/';
const quick = process.env.QUICK === '1';
const browser = await chromium.launch({
    channel: process.env.CHROMIUM_EXECUTABLE_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    args: [
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
    ],
});
const deadline = quick ? setTimeout(() => browser.close().catch(() => {}), 37000) : null;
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
    await Promise.all(pages.map((p) => p.waitForSelector('canvas[data-player-screen-x][data-presented-clock]')));
    const starts = await Promise.all(pages.map(snap));
    for (const start of starts) {
        assert.ok(+start.playerScreenX < +start.opponentX, 'own fighter begins on the left in both seats');
        assert.ok(+start.x < 0 && +start.opponentRootX > 0, 'local display coordinates use the same orientation');
    }
    for (const [i, page] of pages.entries()) {
        const color = await page.locator('#player-health-fill').evaluate((el) => getComputedStyle(el).backgroundImage);
        assert.ok(
            color.includes(seats[i] === 'red' ? '255, 186, 153' : '147, 219, 255'),
            'own gauge matches the fighter color',
        );
    }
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
    const observe = (p) =>
        p.evaluate(
            () =>
                new Promise((resolve) => {
                    const rows = [];
                    const start = performance.now();
                    const sample = (now) => {
                        const c = document.querySelector('canvas').dataset;
                        rows.push([now, Number(c.presentedClock), Number(c.playerScreenX), Number(c.opponentX)]);
                        if (now - start < 850) requestAnimationFrame(sample);
                        else resolve(rows);
                    };
                    requestAnimationFrame(sample);
                }),
        );
    const x0 = +scored[0].x,
        remoteX0 = +scored[1].opponentRootX;
    const traces = Promise.all(pages.map(observe));
    await desktop.keyboard.down('KeyA');
    await desktop.waitForTimeout(500);
    await desktop.keyboard.up('KeyA');
    await desktop.waitForFunction((x) => +document.querySelector('canvas').dataset.x < x - 0.04, x0);
    await touch.waitForFunction((x) => +document.querySelector('canvas').dataset.opponentRootX > x + 0.04, remoteX0);
    const sampled = await traces;
    for (const [i, rows] of sampled.entries()) {
        const ds = rows
            .slice(1)
            .map((row, k) => row[0] - rows[k][0])
            .sort((a, b) => a - b);
        const poseChanges = rows.slice(1).filter((row, k) => row[1] > rows[k][1]).length;
        const coordinateChanges = rows
            .slice(1)
            .filter((row, k) => Math.abs(row[2] - rows[k][2]) + Math.abs(row[3] - rows[k][3]) > 1e-5).length;
        const hz = ((rows.length - 1) * 1000) / (rows.at(-1)[0] - rows[0][0]);
        console.log('native sampled display', seats[i], {
            rows: rows.length,
            rafHz: hz,
            p95Ms: ds[Math.ceil(ds.length * 0.95) - 1],
            poseChanges,
            coordinateChanges,
        });
        assert.ok(poseChanges > 0 && coordinateChanges > 0, 'actual  render shows changing pose and screen projection');
    }
    const beforeTouch = await Promise.all(pages.map(snap));
    const z0 = +beforeTouch[1].z,
        remoteZ0 = +beforeTouch[0].opponentRootZ;
    const pad = await touch.locator('#stick').boundingBox();
    assert.ok(pad);
    const cdp = await touch.context().newCDPSession(touch);
    const x = pad.x + pad.width / 2,
        y = pad.y + pad.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + pad.height * 0.3 }] });
    await touch.waitForTimeout(350);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.waitForFunction((z) => +document.querySelector('canvas').dataset.z > z + 0.04, z0);
    await desktop.waitForFunction((z) => +document.querySelector('canvas').dataset.opponentRootZ < z - 0.04, remoteZ0);
    console.log('desktop movement / touch stick seen by opponent');
    if (!quick) {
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
            pages.map((p) =>
                p.waitForSelector('body[data-seat] canvas[data-match-phase="fighting"]', { timeout: 90000 }),
            ),
        );
        await touch.close();
        await desktop.waitForFunction(() => document.body.dataset.screen === 'main', { timeout: 30000 });
        assert.equal(await desktop.locator('#online-start').isEnabled(), true);
    }
    assert.deepEqual(errors, []);
    console.log(
        quick ? 'Paired perspective, confirmed score, desktop/touch motion passed' : 'cancel/rematch/disconnect passed',
    );
} finally {
    if (deadline) clearTimeout(deadline);
    await browser.close();
    console.log('browser closed');
}
