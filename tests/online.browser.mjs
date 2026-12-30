// Live smoke: two independent browser contexts use the actual public matcher, signaling and WebRTC.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const site = 'https://byh-playground.github.io/bloom-taekwondo/';
const quick = process.env.QUICK === '1';
const androidRole = process.env.DUEL_ANDROID_ROLE;
const firstFrameOnly = process.env.DUEL_FIRST_FRAME === '1';
const ackWitness = process.env.DUEL_STATE_ACK_WITNESS === '1';
const holdFirstPose = process.env.DUEL_FIRST_POSE_HOLD === '1';
const visualWitness = process.env.DUEL_VISUAL_DROP_WITNESS === '1';
assert.ok(!holdFirstPose || firstFrameOnly, 'first physical sample hold must accompany first RAF witness');
assert.ok(!visualWitness || (androidRole && !firstFrameOnly && !ackWitness));
const heavyHoldMs = 220;
const ackKind = process.env.DUEL_ACK_KIND ?? 'light';
assert.ok(['light', 'heavy'].includes(ackKind));
assert.ok(
    !ackWitness || (androidRole && !firstFrameOnly),
    'DUEL_STATE_ACK_WITNESS requires DUEL_ANDROID_ROLE and no first-frame hold',
);
assert.ok(!firstFrameOnly || androidRole, 'DUEL_FIRST_FRAME requires DUEL_ANDROID_ROLE');
assert.ok(!androidRole || ['host', 'guest'].includes(androidRole), 'DUEL_ANDROID_ROLE must be host or guest');
const androidViewport =
    process.env.DUEL_ANDROID_LANDSCAPE === '1' ? { width: 915, height: 412 } : { width: 412, height: 915 };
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
const deadline = quick ? setTimeout(() => browser.close().catch(() => {}), androidRole ? 55000 : 37000) : null;
async function run() {
    const errors = [];
    const assigned = new Map();
    const pages = await Promise.all(
        [false, true].map(async (mobile) => {
            const c = await browser.newContext({
                hasTouch: mobile,
                ...(mobile && androidRole
                    ? {
                          isMobile: true,
                          deviceScaleFactor: 2.625,
                          userAgent:
                              'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
                      }
                    : {}),
                viewport: mobile
                    ? androidRole
                        ? androidViewport
                        : { width: 390, height: 844 }
                    : { width: 1000, height: 700 },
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
                ({ delay, holdFirst, observeAck, holdPose, observePose }) => {
                    if (observeAck || observePose) {
                        // Hold only the delivery of an already-received movement
                        // ACK to Main. The real Worker remains available for the
                        // user's next actual touch and all physics/RTC traffic.
                        const NativeWorker = window.Worker;
                        const record = (event) => window.__duelAckTrace.push({ ...event, at: performance.now() });
                        window.__duelAckTrace = [];
                        if (observeAck) {
                            window.__duelTouch = {};
                            for (const type of ['pointerdown', 'pointerup']) {
                                document.addEventListener(
                                    type,
                                    (event) => {
                                        if (
                                            event.pointerType === 'touch' &&
                                            event.target === document.querySelector('canvas')
                                        )
                                            window.__duelTouch[type] = {
                                                physical: event.timeStamp,
                                                received: performance.now(),
                                            };
                                    },
                                    true,
                                );
                            }
                        }
                        let armed = false;
                        window.__armDuelAck = () => {
                            window.__duelAckTrace.length = 0;
                            armed = true;
                        };
                        window.Worker = class extends NativeWorker {
                            #online = false;
                            #held = [];
                            #holding = holdPose;
                            postMessage(data, ...rest) {
                                if (data.kind === 'command' && data.command?.type === 'online-start') {
                                    this.#online = true;
                                    window.__holdDuelPose = () => {
                                        this.#holding = true;
                                    };
                                    window.__releaseDuelPose = () => {
                                        this.#holding = false;
                                        for (const resume of this.#held.splice(0)) resume();
                                    };
                                    window.__heldDuelPoseCount = () => this.#held.length;
                                } else if (data.kind === 'command' && data.command?.type === 'online-close')
                                    this.#online = false;
                                if (data.kind === 'command' && data.command?.type === 'online-input') {
                                    const c = data.command.command;
                                    const lane = c.lane;
                                    record({ type: 'post', lane, kind: c.attack?.kind, age: c.attack?.age });
                                }
                                return super.postMessage(data, ...rest);
                            }
                            set onmessage(handler) {
                                super.onmessage = (event) => {
                                    if (
                                        this.#online &&
                                        this.#holding &&
                                        (event.data.kind === 'frame' ||
                                            (event.data.kind === 'event' &&
                                                event.data.event?.type === 'pose-published' &&
                                                event.data.event.context.type === 'online'))
                                    ) {
                                        this.#held.push(() => handler.call(this, event));
                                        return;
                                    }
                                    if (event.data.kind === 'event' && event.data.event?.type === 'input-ack') {
                                        const lane = event.data.event.lane;
                                        if (lane === 'state' && armed) {
                                            armed = false;
                                            record({ type: 'worker-ack-held', lane });
                                            setTimeout(() => {
                                                record({ type: 'main-ack-delivered', lane });
                                                handler.call(this, event);
                                            }, 240);
                                            return;
                                        }
                                        record({ type: 'worker-ack', lane });
                                    }
                                    handler.call(this, event);
                                };
                            }
                            get onmessage() {
                                return super.onmessage;
                            }
                        };
                    }
                    if (holdFirst) {
                        const nativeRaf = window.requestAnimationFrame.bind(window);
                        let held = true;
                        const callbacks = [];
                        window.requestAnimationFrame = (callback) =>
                            nativeRaf((now) => {
                                if (held && document.body?.dataset.seat) callbacks.push(callback);
                                else callback(now);
                            });
                        window.__releaseFirstDuelFrame = () => {
                            held = false;
                            for (const callback of callbacks.splice(0)) nativeRaf(callback);
                        };
                    }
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
                {
                    delay: Number(process.env.DUEL_ONEWAY_MS ?? 0),
                    holdFirst: mobile && firstFrameOnly,
                    observeAck: mobile && ackWitness,
                    holdPose: mobile && holdFirstPose,
                    observePose: mobile && (holdFirstPose || visualWitness),
                },
            );
            const p = await c.newPage();
            p.on('websocket', (ws) => {
                if (!ws.url().includes('bloom-matchmaking.byh-playground.workers.dev/matchmaking')) return;
                ws.on('framereceived', ({ payload }) => {
                    if (typeof payload !== 'string') return;
                    try {
                        const event = JSON.parse(payload);
                        if (event.type === 'matched') assigned.set(p, event.matchId);
                    } catch {
                        /* not a matchmaking assignment */
                    }
                });
            });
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
    const search = async (p) => {
        const method = p === touch ? 'tap' : 'click';
        await p.locator('#online-start')[method]();
        await p.locator('#online-sparring')[method]();
    };
    await search(desktop);
    await desktop.waitForFunction(() => !document.querySelector('#online-cancel').hidden);
    await desktop.locator('#online-cancel').click();
    assert.equal(await desktop.locator('#online-start').isEnabled(), true);
    if (androidRole) {
        const first = androidRole === 'host' ? touch : desktop;
        const second = androidRole === 'host' ? desktop : touch;
        assigned.clear();
        await search(first);
        await first.waitForFunction(() => document.querySelector('#online-status').textContent.includes('기다리는'));
        await search(second);
    } else await Promise.all([search(desktop), search(touch)]);
    if (holdFirstPose) {
        await touch.waitForFunction(() => window.__heldDuelPoseCount?.() > 0);
        assert.equal(
            await touch.locator('body').getAttribute('data-seat'),
            null,
            'transport readiness must not expose actionable controls before a physical sample',
        );
        assert.equal(await touch.locator('#arena').getAttribute('data-presented-clock'), null);
        await touch.evaluate(() => window.__releaseDuelPose());
    }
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
    const snap = (p) => p.locator('#arena').evaluate((c) => ({ ...c.dataset }));
    const seats = await Promise.all(pages.map((p) => p.locator('body').getAttribute('data-seat')));
    assert.deepEqual([...seats].sort(), ['blue', 'red']);
    if (androidRole) {
        assert.equal(seats[1], androidRole === 'host' ? 'blue' : 'red');
        assert.ok(
            assigned.get(desktop) && assigned.get(desktop) === assigned.get(touch),
            'only the two test participants are matched',
        );
    }
    const cdp = await touch.context().newCDPSession(touch);
    const opponentTouch = async (frame) => {
        const point = { x: +frame.opponentX, y: +frame.opponentY, id: 2 };
        assert.equal(await touch.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point), 'CANVAS');
        return point;
    };
    const endTouch = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const holdHeavy = async (frame) => {
        const target = await opponentTouch(frame);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
        // A heavy strike must start while the finger is still down, even with RAF held.
        try {
            await touch.waitForFunction(
                (id) => +document.querySelector('canvas').dataset.lastId === id + 1,
                +(frame.lastId || 0),
                { timeout: 2500, polling: 25 },
            );
        } finally {
            await endTouch();
        }
        assert.equal((await snap(touch)).lastKind, 'heavy');
    };
    if (firstFrameOnly) {
        const before = await snap(touch);
        try {
            assert.notEqual(before.presentedClock, undefined);
            await holdHeavy(before);
            const after = await snap(touch);
            assert.equal(after.presentedClock, before.presentedClock, 'attack must not require the next RAF');
            console.log('First presented-frame touch before next RAF', {
                seat: seats[1],
                before: before.presentedClock,
                lastId: after.lastId,
                phase: after.phase,
            });
        } finally {
            await touch.evaluate(() => window.__releaseFirstDuelFrame());
        }
        assert.deepEqual(errors, []);
        return;
    }
    await Promise.all(pages.map((p) => p.waitForSelector('canvas[data-player-screen-x][data-presented-clock]')));
    const starts = await Promise.all(pages.map(snap));
    if (visualWitness) {
        const before = await snap(touch);
        await touch.evaluate(() => window.__holdDuelPose());
        const target = { x: +before.opponentX, y: +before.opponentY };
        await touch.touchscreen.tap(target.x, target.y);
        await touch.waitForFunction(
            (hp) => +document.querySelector('canvas').dataset.opponentHealth < hp,
            +before.opponentHealth,
        );
        const scored = await snap(touch);
        const label = await touch.locator('#action-label').textContent();
        assert.ok(
            label.includes('적중'),
            'confirmed contact must produce actual hit feedback despite all physical display samples being withheld',
        );
        assert.equal(+scored.lastId, +before.lastId + 1);
        await desktop.waitForFunction(
            (hp) => +document.querySelector('canvas').dataset.playerHealth === hp,
            +scored.opponentHealth,
        );
        assert.ok(await touch.evaluate(() => window.__heldDuelPoseCount() > 0));
        await touch.evaluate(() => window.__releaseDuelPose());
        await touch.waitForFunction(
            (clock) => +document.querySelector('canvas').dataset.presentedClock > clock,
            +before.presentedClock,
        );
        await touch.waitForTimeout(850);
        assert.equal(
            +(await snap(touch)).lastId,
            +before.lastId + 1,
            'later display replay cannot re-trigger the edge',
        );
        assert.deepEqual(errors, []);
        console.log('Reliable contact on held pose lane', seats[1], scored.opponentHealth, label);
        return;
    }
    if (ackWitness) {
        const pad = await touch.locator('#stick').boundingBox();
        assert.ok(pad);
        const stick = { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2, id: 1 };
        const before = await snap(touch);
        const target = await opponentTouch(before);
        const heavy = ackKind === 'heavy';
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick] });
        if (heavy) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, target] });
            // Place the real 220 ms eligibility edge inside the original 150 ms ACK window.
            await touch.waitForTimeout(heavyHoldMs - 90);
        }
        await touch.evaluate(() => window.__armDuelAck());
        stick.x += pad.width * 0.08;
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: heavy ? [stick, target] : [stick],
        });
        await touch.waitForFunction(() => window.__duelAckTrace.some((e) => e.type === 'worker-ack-held'), null, {
            polling: 10,
        });
        if (!heavy) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, target] });
            await endTouch();
        }
        let started = false;
        try {
            await touch.waitForFunction(
                (id) => +document.querySelector('canvas').dataset.lastId === id + 1,
                +(before.lastId || 0),
                { timeout: 2500, polling: 25 },
            );
            started = true;
        } catch {
            /* explicit assertion below */
        }
        if (heavy) await endTouch();
        const { trace, gesture } = await touch.evaluate(() => ({
            trace: window.__duelAckTrace,
            gesture: window.__duelTouch,
        }));
        // The hold timer starts at DOM receipt. Hardware timestamps still distinguish a quick release.
        const eligible = heavy ? gesture.pointerdown.received + heavyHoldMs : gesture.pointerup.received;
        assert.ok(
            gesture.pointerup.physical >= gesture.pointerdown.physical,
            'a real canvas press and release were observed',
        );
        assert.equal(gesture.pointerup.physical - gesture.pointerdown.physical >= heavyHoldMs, heavy);

        const hold = trace.find((e) => e.type === 'worker-ack-held');
        assert.equal(trace.filter((e) => e.type === 'post' && e.kind).length, 1, 'one attack per touch');
        const delivered = trace.find((e) => e.type === 'main-ack-delivered');
        const edge = trace.find((e) => e.type === 'post' && e.kind === ackKind);
        console.log('Movement ACK scheduling witness', {
            seat: seats[1],
            kind: ackKind,
            started,
            eligible,
            gesture,
            hold,
            edge,
            delivered,
            trace: trace.slice(0, 16),
        });
        assert.ok(
            started && edge && hold.at <= eligible && edge.at >= hold.at && edge.at < hold.at + 150,
            'fresh touch reaches available Worker independently of held movement ACK',
        );
        await touch.waitForFunction(() => window.__duelAckTrace.some((e) => e.type === 'main-ack-delivered'), null, {
            polling: 10,
        });
        assert.ok(
            edge.at <
                (await touch.evaluate(() => window.__duelAckTrace.find((e) => e.type === 'main-ack-delivered').at)),
            'edge precedes unrelated acknowledgement callback',
        );
        assert.equal((await snap(touch)).lastKind, ackKind);
        await touch.waitForFunction(
            (hp) => +document.querySelector('canvas').dataset.opponentHealth < hp,
            +before.opponentHealth,
            { timeout: 2500, polling: 25 },
        );
        const scored = await snap(touch);
        await desktop.waitForFunction(
            (hp) => +document.querySelector('canvas').dataset.playerHealth === hp,
            +scored.opponentHealth,
            { timeout: 2500, polling: 25 },
        );
        const remote = await snap(desktop);
        console.log('Real confirmed contact', {
            kind: ackKind,
            phase: scored.phase,
            local: [scored.playerHealth, scored.opponentHealth],
            remote: [remote.playerHealth, remote.opponentHealth],
            ticks: [scored.netTick, scored.netConfirmed, remote.netTick, remote.netConfirmed],
        });
        await touch.waitForTimeout(850);
        assert.equal(+(await snap(touch)).lastId, +before.lastId + 1, 'input release does not replay the edge');
        assert.deepEqual(errors, []);
        return;
    }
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
    await desktop.waitForFunction(() => +document.querySelector('canvas').dataset.opponentHealth < 200);
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.playerHealth < 200);
    const firstReceipt = performance.now() - firstSend;
    await touch.waitForTimeout(2000);
    const secondSend = performance.now();
    await strike(touch, true);
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.phase > 0);
    const touchMotion = performance.now() - secondSend;
    await touch.waitForFunction(() => +document.querySelector('canvas').dataset.opponentHealth < 200);
    await desktop.waitForFunction(() => +document.querySelector('canvas').dataset.playerHealth < 200);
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
    let scored = await Promise.all(pages.map(snap));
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
    const x = pad.x + pad.width / 2,
        y = pad.y + pad.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + pad.height * 0.3 }],
    });
    await touch.waitForTimeout(350);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.waitForFunction((z) => +document.querySelector('canvas').dataset.z > z + 0.04, z0);
    await desktop.waitForFunction((z) => +document.querySelector('canvas').dataset.opponentRootZ < z - 0.04, remoteZ0);
    console.log('desktop movement / touch stick seen by opponent');
    if (androidRole) {
        // A real non-primary touch while the joystick owns a primary pointer
        // must be accepted on either canonical seat, not only a lone tap.
        await touch.waitForFunction(() => {
            const d = document.querySelector('canvas').dataset;
            return d.phase === '0' && !d.recovery && d.matchPhase === 'fighting';
        });
        const heavyBefore = await snap(touch);
        await holdHeavy(heavyBefore);
        await touch.waitForFunction(() => {
            const d = document.querySelector('canvas').dataset;
            return d.phase === '0' && !d.recovery && d.matchPhase === 'fighting';
        });
        const before = await snap(touch);
        const a = await opponentTouch(before);
        const stick = { x, y, id: 1 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, a] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.waitForFunction(
            (id) => +document.querySelector('canvas').dataset.lastId === id + 1,
            +before.lastId,
        );
        assert.equal((await snap(touch)).lastKind, 'light');
        await touch.waitForTimeout(850);
        assert.equal(+(await snap(touch)).lastId, +before.lastId + 1, 'released touches cannot start extra attacks');
        scored = await Promise.all(pages.map(snap));
        console.log('Android emulation role/light/heavy/non-primary touch verified', seats[1], androidViewport);
    }
    await touch.tap('#game-menu');
    await touch.waitForSelector('#pause-panel[open]');
    await touch.waitForSelector('#online-menu-note');
    const openingTick = +(await snap(touch)).netTick;
    await touch.tap('#sound-details > summary');
    await touch.waitForSelector('#pause-sound');
    await touch.waitForFunction((tick) => +document.querySelector('#arena').dataset.netTick > tick + 3, openingTick, {
        timeout: 5000,
    });
    await touch.tap('#resume');
    await touch.waitForSelector('#pause-panel', { state: 'hidden' });
    assert.equal((await snap(touch)).lastId, scored[1].lastId, 'opening the peer menu must not kick');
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
        await touch.waitForSelector('#rematch-status[data-state="offered"]');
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
}
try {
    await run();
} finally {
    if (deadline) clearTimeout(deadline);
    await browser.close();
    console.log('browser closed');
}
