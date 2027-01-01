import { POISE_MAX } from '../src/dojang/combat.js';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { holdPresentation } from './presentation-fixture.mjs';
async function checkMenuSuppressed(page, selector) {
    const cancelled = await page
        .locator(selector)
        .evaluate(
            (node) =>
                !node.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true })),
        );
    assert.ok(cancelled, 'unexpected context menu on ' + selector);
}
const BROWSER = await chromium.launch({
    args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
async function pushAndRecover(page, fire) {
    await holdPresentation(page);
    const begin = await page.evaluate(() => window.__physicalSerial);
    try {
        await fire();
        await page.waitForFunction(
            (serial) => window.__physicalFrames.some((f) => f.serial > serial && f.push && f.uiPush),
            begin,
            { polling: 20 },
        );
    } catch (error) {
        console.log(
            'practice impact receipt',
            JSON.stringify(
                await page.evaluate(
                    (serial) => ({
                        edges: window.__localEdgeTrace.slice(-4),
                        frames: window.__physicalFrames.filter((f) => f.serial > serial).slice(0, 12),
                    }),
                    begin,
                ),
            ),
        );
        throw error;
    } finally {
        await page.evaluate(() => window.resumeRender());
    }
    await page.waitForFunction(
        (serial) => {
            const trail = window.__physicalFrames.filter((f) => f.serial > serial);
            const down = trail.findIndex((f) => f.down);
            return down >= 0 && trail.slice(down + 1).some((f) => !f.down && !f.recovery);
        },
        begin,
        { polling: 20 },
    );
    await page.waitForSelector('canvas[data-recovery=""][data-down="false"]');
}
try {
    for (const MOBILE of [false, true]) {
        const viewport = MOBILE ? { width: 390, height: 844 } : { width: 960, height: 600 };
        const TRANSPORT = await BROWSER.newPage({ viewport, hasTouch: MOBILE });
        // No mocked clock here: delay delivery of exactly one genuine click,
        // then inspect the actual Worker response for an expired attack.
        await TRANSPORT.addInitScript(() => {
            const send = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (message, ...args) {
                const input =
                    message.kind === 'command' && message.command?.type === 'local-input' && message.command.command;
                if (window.delayNextAttack && input?.attack && Number.isFinite(input.sentAtMs)) {
                    window.delayNextAttack = false;
                    // The independent Worker keeps publishing while delivery is held.
                    // Observe only a pose after the actual delayed edge ACK.
                    let acknowledged = false;
                    const reply = ({ data }) => {
                        if (data.kind !== 'event') return;
                        if (data.event?.type === 'local-ack' && data.event.lane === 'edge') acknowledged = true;
                        if (!acknowledged || data.event?.type !== 'pose-published') return;
                        this.removeEventListener('message', reply);
                        const f = data.event.metadata;
                        window.delayedReply = { id: f.last?.id ?? 0, queued: f.queued, hits: f.hits };
                    };
                    this.addEventListener('message', reply);
                    setTimeout(() => send.call(this, message, ...args), 225);
                } else send.call(this, message, ...args);
            };
        });
        await TRANSPORT.goto(process.env.SITE || pathToFileURL('portable.html').href);
        await TRANSPORT.locator('#practice-start')[MOBILE ? 'tap' : 'click']();
        await TRANSPORT.waitForSelector('canvas[data-last-id="0"]');
        const transportAttack = () => (MOBILE ? TRANSPORT.touchscreen.tap(252, 416) : TRANSPORT.mouse.click(561, 291));
        await TRANSPORT.evaluate(() => (window.delayNextAttack = true));
        await transportAttack();
        await TRANSPORT.waitForFunction(() => window.delayedReply);
        assert.deepEqual(await TRANSPORT.evaluate(() => window.delayedReply), { id: 0, queued: false, hits: 0 });
        await transportAttack();
        await TRANSPORT.waitForFunction(() => document.querySelector('#hits').textContent === '01');
        assert.equal(await TRANSPORT.locator('#arena').getAttribute('data-last-id'), '1');
        await TRANSPORT.close();
        console.log(MOBILE ? 'touch transport expiry passed' : 'mouse transport expiry passed');

        const PAGE = await BROWSER.newPage({ viewport, hasTouch: MOBILE });
        // The dedicated Worker owns time; this scenario uses real user events
        // and actual physical state, not a virtual Main/RAF clock.
        await PAGE.addInitScript(() => {
            const send = Worker.prototype.postMessage;
            window.__localInputTrace = [];
            window.__localEdgeTrace = [];
            window.__pointerTrace = [];
            window.__physicalSerial = 0;
            window.__physicalFrames = [];
            window.addEventListener(
                'pointerdown',
                (event) => {
                    const data = document.querySelector('canvas')?.dataset;
                    if (data)
                        window.__pointerTrace.push({
                            now: performance.now(),
                            stamp: event.timeStamp,
                            target: event.target.id,
                            ...window.__authorityPhase,
                        });
                },
                true,
            );
            const observed = new WeakSet();
            Worker.prototype.postMessage = function (message, ...args) {
                if (!observed.has(this)) {
                    observed.add(this);
                    this.addEventListener('message', ({ data }) => {
                        const event = data.event;
                        if (
                            event?.type === 'local-confirmed' &&
                            window.__comboArmed &&
                            !window.__firstPoise &&
                            event.stable.match?.opponentHealth < 200 &&
                            event.stable.last?.id === 1
                        ) {
                            const meter = document.querySelector('#target-poise-meter'),
                                canvas = document.querySelector('canvas').dataset;
                            window.__firstPoise = {
                                value: meter.dataset.value,
                                broken: meter.dataset.broken,
                                aria: meter.getAttribute('aria-valuenow'),
                                diagnostic: canvas.targetPoise,
                                diagnosticBroken: canvas.targetPoiseBroken,
                                health: event.stable.match.opponentHealth,
                            };
                        }
                        if (event?.type !== 'pose-published' || event.context.type !== 'local') return;
                        const f = event.metadata;
                        const canvas = document.querySelector('canvas').dataset;
                        window.__authorityPhase = { phase: f.phase, id: String(f.last?.id ?? 0), clock: f.clock };
                        window.__physicalFrames.push({
                            serial: ++window.__physicalSerial,
                            ...window.__authorityPhase,
                            epoch: event.context.epoch,
                            push: f.sincePush < 0.6,
                            uiPush: canvas.push === 'true',
                            down: !!f.groundedFall,
                            recovery: f.recovery,
                            kind: f.last?.kind,
                            combo: f.combo,
                        });
                        if (window.__physicalFrames.length > 2048) window.__physicalFrames.shift();
                        if (window.__comboArmed && f.last?.id === 1) {
                            const receipt = window.__openingReceipt;
                            const mark = { clock: f.clock, phase: f.phase, hit: f.last.hit, combo: f.combo };
                            receipt.started ??= mark;
                            if (f.last.hit) receipt.contact ??= mark;
                            if (!f.phase) receipt.recovered ??= mark;
                        }
                        if (
                            window.__comboArmed &&
                            window.__firstPoise &&
                            f.last?.id === 1 &&
                            f.last.hit &&
                            f.phase === 0 &&
                            f.combo
                        ) {
                            window.__comboArmed = false;
                            const receipt = window.__openingReceipt;
                            window.deliverCombo(receipt.x, receipt.y).then(
                                () => {
                                    window.__comboDone = true;
                                },
                                (error) => {
                                    window.__comboError = String(error);
                                },
                            );
                        }
                        if (window.__earlyBurstArmed && f.last?.id === 1 && f.phase > 0 && f.phase < 0.25) {
                            window.__earlyBurstArmed = false;
                            window.__pointerTrace = [];
                            window.deliverEarlyBurst().then(
                                () => {
                                    window.__burstDone = true;
                                },
                                (error) => {
                                    window.__burstError = String(error);
                                },
                            );
                        }
                        if (
                            window.__resumeWitness &&
                            window.__resumeWitness.first === undefined &&
                            f.clock > window.__resumeWitness.frozen
                        )
                            window.__resumeWitness.first = f.clock;
                    });
                }
                if (
                    message.command?.type === 'local-pause' &&
                    message.command.paused === false &&
                    window.__authorityPhase
                )
                    window.__resumeWitness = { frozen: window.__authorityPhase.clock };
                if (message.command?.type === 'local-input' && message.command.command.lane === 'edge') {
                    const c = message.command.command;
                    window.__localEdgeTrace.push({
                        sentAtMs: c.sentAtMs,
                        attack: c.attack,
                        jump: c.jump,
                        clear: c.clearAttack,
                        authority: window.__authorityPhase,
                    });
                }
                if (
                    message.kind === 'command' &&
                    message.command?.type === 'local-input' &&
                    message.command.command.attack
                ) {
                    const command = message.command.command;
                    const trace = {
                        kind: command.attack.kind,
                        sentAtMs: command.sentAtMs,
                        phase: document.querySelector('canvas').dataset.phase,
                        age: command.attack.age,
                        target: command.attack.target,
                        frames: [],
                    };
                    window.__localInputTrace.push(trace);
                    const receipt = ({ data }) => {
                        if (data.kind !== 'event' || data.event?.type !== 'pose-published') return;
                        const f = data.event.metadata;
                        trace.frames.push({
                            id: f.last?.id,
                            hit: f.last?.hit,
                            phase: f.phase,
                            queued: f.queued,
                            hp: f.match?.opponentHealth,
                            clock: f.clock,
                        });
                        if (trace.frames.length >= 45 || f.last?.hit) this.removeEventListener('message', receipt);
                    };
                    this.addEventListener('message', receipt);
                }
                return send.call(this, message, ...args);
            };
        });
        const ERRORS = [];
        PAGE.on('pageerror', (e) => ERRORS.push(e.message));
        if (process.env.SITE && !MOBILE) {
            await PAGE.route('**/gamekit-app/*', (route) => route.fulfill({ status: 404, body: 'missing' }));
            await PAGE.goto(process.env.SITE);
            await PAGE.waitForSelector('[data-gamekit-load-error]');
            await PAGE.unroute('**/gamekit-app/*');
            await PAGE.locator('[data-gamekit-load-error] button').click();
        } else await PAGE.goto(process.env.SITE || pathToFileURL('portable.html').href);
        await PAGE.locator('#practice-start')[MOBILE ? 'tap' : 'click']();
        await PAGE.waitForSelector('canvas[data-x]');
        // A short demonstration can finish before the next software-rendered RAF.
        // Observe its actual HUD transitions before issuing the real click.
        for (const name of ['앞차기', '돌려차기', '옆차기', '내려차기']) {
            await PAGE.evaluate(() => {
                const canvas = document.querySelector('canvas');
                window.demoTransitions = [];
                const observer = new MutationObserver(() => {
                    const label = canvas.dataset.demo;
                    if ((label || window.demoTransitions.length) && label !== window.demoTransitions.at(-1))
                        window.demoTransitions.push(label);
                    if (window.demoTransitions.length === 2) observer.disconnect();
                });
                observer.observe(canvas, { attributes: true, attributeFilter: ['data-demo'] });
            });
            await PAGE.locator('#show')[MOBILE ? 'tap' : 'click']();
            await PAGE.waitForFunction(() => window.demoTransitions.length === 2, null, { polling: 20 });
            assert.deepEqual(await PAGE.evaluate(() => window.demoTransitions), [name, '']);
        }
        const press = (selector) => PAGE.locator(selector)[MOBILE ? 'tap' : 'click']();
        const leaveGame = async () => {
            await press('#game-menu');
            await press('#pause-home');
            await PAGE.waitForSelector('#main-menu');
        };
        const reenterPractice = async () => {
            await leaveGame();
            await press('#practice-start');
            await PAGE.waitForSelector('canvas[data-last-id="0"][data-x]');
        };
        // Rapid input at the beginning of a kick must expire before the
        // recovery window, including clicks while the Worker is busy.
        const attack = () => (MOBILE ? PAGE.touchscreen.tap(252, 416) : PAGE.mouse.click(561, 291));
        const cdp = await PAGE.context().newCDPSession(PAGE);
        await PAGE.exposeFunction('deliverEarlyBurst', async () => {
            const burst = [];
            for (let i = 0; i < 8; i++) {
                if (MOBILE) {
                    const p = { x: 252, y: 416 };
                    burst.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }));
                    burst.push(cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }));
                } else {
                    const button = i % 2 ? 'right' : 'left';
                    burst.push(
                        cdp.send('Input.dispatchMouseEvent', {
                            type: 'mousePressed',
                            x: 561,
                            y: 291,
                            button,
                            clickCount: 1,
                        }),
                    );
                    burst.push(
                        cdp.send('Input.dispatchMouseEvent', {
                            type: 'mouseReleased',
                            x: 561,
                            y: 291,
                            button,
                            clickCount: 1,
                        }),
                    );
                }
            }
            await Promise.all(burst);
        });
        // Stop only the expensive software renderer before the first click.
        // The real Worker clock continues, so every burst event must be proven
        // to occur during the first kick rather than after its recovery.
        await holdPresentation(PAGE);
        try {
            await PAGE.evaluate(() => {
                window.__earlyBurstArmed = true;
            });
            await attack();
            await PAGE.waitForFunction(() => window.__burstDone || window.__burstError, null, { polling: 20 });
            assert.equal(await PAGE.evaluate(() => window.__burstError), undefined);
            const events = await PAGE.evaluate(() => window.__pointerTrace);
            console.log('early physical input phase', JSON.stringify(events));
            assert.equal(events.length, 8);
            assert.ok(
                events.every((e) => e.id === '1' && e.phase > 0 && e.phase < 0.45),
                JSON.stringify(events),
            );
        } finally {
            await PAGE.evaluate(() => window.resumeRender());
        }
        await PAGE.waitForSelector('canvas[data-phase="0"][data-queued="false"]');
        await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.combo === '');
        assert.equal(await PAGE.locator('#arena').getAttribute('data-last-id'), '1');
        await attack();
        await PAGE.waitForSelector('canvas[data-last-id="2"]');
        const runClock = Number(await PAGE.locator('#arena').getAttribute('data-simulation-clock'));
        await PAGE.keyboard.press('r');
        await PAGE.waitForFunction(
            (previous) => Number(document.querySelector('#arena').dataset.simulationClock) > previous,
            runClock,
        );
        assert.equal(
            await PAGE.locator('#arena').getAttribute('data-last-id'),
            '2',
            'R must not clear the current run',
        );
        await reenterPractice();
        assert.equal(await PAGE.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        // A fresh real click after re-entry must reach the idle Worker even if
        // rendering is throttled for longer than the 150 ms input lifetime.
        // This suspends only RAF callbacks, not DOM events or Worker replies.
        await holdPresentation(PAGE);
        try {
            const beforeClock = Number(await PAGE.locator('#arena').getAttribute('data-simulation-clock'));
            await PAGE.waitForTimeout(250);
            await PAGE.waitForFunction(
                (before) => Number(document.querySelector('canvas').dataset.simulationClock) > before,
                beforeClock,
                { polling: 20 },
            );
            await attack();
            await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.lastId === '1', null, {
                polling: 20,
            });
            await PAGE.waitForTimeout(200);
        } finally {
            await PAGE.evaluate(() => window.resumeRender());
        }
        await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '01');
        assert.equal(await PAGE.locator('#arena').getAttribute('data-last-id'), '1');
        const pushPoint = MOBILE ? await PAGE.locator('#push').boundingBox() : null;
        await pushAndRecover(PAGE, () =>
            MOBILE
                ? PAGE.touchscreen.tap(pushPoint.x + pushPoint.width / 2, pushPoint.y + pushPoint.height / 2)
                : PAGE.keyboard.press('q'),
        );
        await reenterPractice();
        await PAGE.waitForSelector('canvas[data-x][data-jumps="0"]');
        if (!MOBILE) {
            await PAGE.keyboard.down('w');
            await PAGE.keyboard.down('a');
            await PAGE.waitForFunction(() => {
                const D = document.querySelector('canvas').dataset;
                return +D.x < -0.7 && +D.z < -0.15;
            });
            await PAGE.keyboard.up('a');
            await PAGE.keyboard.up('w');
            await PAGE.keyboard.down('s');
            await PAGE.keyboard.down('d');
            await PAGE.waitForFunction(() => +document.querySelector('canvas').dataset.z > 0.05);
            await PAGE.keyboard.up('s');
            await PAGE.keyboard.up('d');
            await reenterPractice();
            await PAGE.waitForSelector('canvas[data-x][data-jumps="0"]');
            await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '00');
            // Real jump + aimed click without stalling the independent Worker.
            await holdPresentation(PAGE);
            try {
                await Promise.all([
                    cdp.send('Input.dispatchKeyEvent', {
                        type: 'rawKeyDown',
                        code: 'Space',
                        key: ' ',
                        windowsVirtualKeyCode: 32,
                        nativeVirtualKeyCode: 32,
                    }),
                    cdp.send('Input.dispatchMouseEvent', {
                        type: 'mousePressed',
                        x: 561,
                        y: 232,
                        button: 'left',
                        clickCount: 1,
                    }),
                    cdp.send('Input.dispatchMouseEvent', {
                        type: 'mouseReleased',
                        x: 561,
                        y: 232,
                        button: 'left',
                        clickCount: 1,
                    }),
                    cdp.send('Input.dispatchKeyEvent', {
                        type: 'keyUp',
                        code: 'Space',
                        key: ' ',
                        windowsVirtualKeyCode: 32,
                        nativeVirtualKeyCode: 32,
                    }),
                ]);
                await PAGE.waitForFunction(() => window.__authorityPhase?.id === '1', null, { polling: 20 });
            } catch (error) {
                console.log(
                    'air input receipt',
                    JSON.stringify(
                        await PAGE.evaluate(() => ({
                            edges: window.__localEdgeTrace.slice(-6),
                            inputs: window.__localInputTrace.slice(-2),
                            authority: window.__authorityPhase,
                        })),
                    ),
                );
                throw error;
            } finally {
                await PAGE.evaluate(() => window.resumeRender());
            }
            let airContact = false;
            try {
                await PAGE.waitForFunction(
                    () =>
                        document.querySelector('#hits').textContent === '01' &&
                        document.querySelector('#result').textContent.includes('공중'),
                );
                airContact = true;
            } catch {
                /* exact failure receipt below */
            }
            const airState = await PAGE.evaluate(() => ({
                ...document.querySelector('canvas').dataset,
                hits: document.querySelector('#hits').textContent,
                action: document.querySelector('#result').textContent,
                input: window.__localInputTrace.slice(-2),
            }));
            assert.ok(airContact, JSON.stringify(airState));
        } else {
            await PAGE.locator('#jump').tap();
        }
        await PAGE.waitForSelector('canvas[data-jumps="1"][data-height="0.000"]');
        if (!MOBILE) {
            await reenterPractice();
            await PAGE.waitForSelector('canvas[data-jumps="0"]');
            await pushAndRecover(PAGE, () => PAGE.keyboard.press('e'));
            // Return to range manually after knockback, just as in a duel.
            assert.ok(Number(await PAGE.locator('#arena').getAttribute('data-x')) < -0.7);
            await PAGE.keyboard.down('d');
            await PAGE.waitForFunction(() => Number(document.querySelector('canvas').dataset.x) > -0.85);
            await PAGE.keyboard.up('d');
        }
        // Main -> actual collision -> health loss and physical fall -> menu/re-entry -> KO.
        await leaveGame();
        // Arm the first normal pointer input before navigation. The first
        // rendered pose publishes its target coordinates atomically; do not let
        // several slow automation/layout reads choose a later moving guard.
        const matchButton = await PAGE.locator('#match-start').boundingBox();
        await PAGE.exposeFunction('strikeOpening', async (x, y) => {
            if (MOBILE) await PAGE.touchscreen.tap(x, y);
            else await PAGE.mouse.click(x, y);
        });
        await PAGE.exposeFunction('deliverCombo', async (x, y) => {
            if (MOBILE) {
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
                await PAGE.waitForTimeout(265);
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } else await PAGE.mouse.click(x, y, { button: 'right' });
        });
        await PAGE.evaluate(() => {
            const canvas = document.querySelector('canvas');
            const observer = new MutationObserver(() => {
                const data = canvas.dataset;
                const x = Number(data.opponentX),
                    y = Number(data.opponentY);
                if (
                    document.body.dataset.screen !== 'match' ||
                    data.matchPhase !== 'fighting' ||
                    !Number.isFinite(x) ||
                    !Number.isFinite(y) ||
                    data.presentedClock === undefined
                )
                    return;
                observer.disconnect();
                window.__comboArmed = true;
                window.__openingReceipt = {
                    x,
                    y,
                    presentedClock: Number(data.presentedClock),
                    observedAt: performance.now(),
                    authorityClock: window.__authorityPhase?.clock,
                    playerHealth: data.playerHealth,
                    opponentHealth: data.opponentHealth,
                };
                window.strikeOpening(x, y).then(
                    () => {
                        window.__openingDone = true;
                    },
                    (error) => {
                        window.__openingError = String(error);
                    },
                );
            });
            observer.observe(canvas, { attributes: true });
        });
        await holdPresentation(PAGE);
        try {
            const point = { x: matchButton.x + matchButton.width / 2, y: matchButton.y + matchButton.height / 2 };
            if (MOBILE) await PAGE.touchscreen.tap(point.x, point.y);
            else await PAGE.mouse.click(point.x, point.y);
            await PAGE.waitForFunction(() => window.__openingDone || window.__openingError, null, { polling: 20 });
            assert.equal(await PAGE.evaluate(() => window.__openingError), undefined);
            await PAGE.waitForFunction(() => window.__comboDone || window.__comboError, null, { polling: 20 });
            assert.equal(await PAGE.evaluate(() => window.__comboError), undefined);
            await PAGE.waitForFunction(
                () => {
                    const canvas = document.querySelector('canvas').dataset;
                    return (
                        canvas.lastId === '2' &&
                        canvas.lastKind === 'heavy' &&
                        !document.querySelector('#combo').hidden &&
                        document.querySelector('#combo').textContent.includes('강')
                    );
                },
                null,
                { polling: 20 },
            );
        } catch (error) {
            console.log(
                'opening/combination receipt',
                JSON.stringify(
                    await PAGE.evaluate(() => ({
                        opening: window.__openingReceipt,
                        pointers: window.__pointerTrace.slice(-3),
                        firstPoise: window.__firstPoise,
                        input: window.__localInputTrace.slice(-3),
                        frames: window.__physicalFrames.slice(-6),
                    })),
                ),
            );
            throw error;
        } finally {
            await PAGE.evaluate(() => window.resumeRender());
        }
        const receipt = await PAGE.evaluate(() => window.__openingReceipt);
        console.log('first presented opening receipt', JSON.stringify(receipt));
        assert.equal(receipt.playerHealth, '200');
        assert.equal(receipt.opponentHealth, '200');
        assert.equal(await PAGE.locator('#show').isVisible(), false);
        assert.equal(await PAGE.locator('#push').isVisible(), false);
        const poise = await PAGE.evaluate(() => window.__firstPoise);
        assert.ok(poise.health < 200, JSON.stringify(poise));
        assert.ok(Number(poise.value) > 0 && Number(poise.value) < POISE_MAX, JSON.stringify(poise));
        assert.equal(poise.broken, 'false');
        assert.equal(poise.aria, poise.value);
        assert.equal(poise.diagnostic, poise.value);
        assert.equal(poise.diagnosticBroken, poise.broken);
        await checkMenuSuppressed(PAGE, '#arena');
        assert.equal(await PAGE.locator('header nav button:visible').count(), 1);
        await press('#game-menu');
        await PAGE.waitForTimeout(100);
        await checkMenuSuppressed(PAGE, '#resume');
        assert.equal(await PAGE.locator('#guide-details').getAttribute('open'), null);
        await press('#guide-details > summary');
        await PAGE.waitForSelector('#move-list');
        assert.equal(await PAGE.locator('#move-list div').count(), 10);
        await press('#guide-details > summary');
        const time = await PAGE.locator('#match-time').textContent();
        const physicsClock = await PAGE.locator('#arena').getAttribute('data-simulation-clock');
        await PAGE.waitForTimeout(1100);
        assert.equal(await PAGE.locator('#match-time').textContent(), time);
        assert.equal(
            await PAGE.locator('#arena').getAttribute('data-simulation-clock'),
            physicsClock,
            'paused Worker must not advance physics',
        );
        await press('#resume');
        await PAGE.waitForFunction(() => Number.isFinite(window.__resumeWitness?.first), null, { polling: 20 });
        const resume = await PAGE.evaluate(() => window.__resumeWitness);
        assert.ok(resume.first - resume.frozen <= 0.11, 'no paused backlog: ' + JSON.stringify(resume));
        await PAGE.waitForSelector('canvas[data-opponent-recovery=""]');
        await leaveGame();
        await press('#match-start');
        await PAGE.waitForSelector('canvas[data-player-health="200"][data-opponent-health="200"]');
        if (!MOBILE) {
            await PAGE.waitForSelector('#replay[open][data-cut="0"]', { timeout: 120_000 });
            assert.equal(await PAGE.locator('#match-result').isVisible(), false);
            await PAGE.waitForSelector('#replay[open][data-cut="1"]');
            assert.equal(await PAGE.locator('#match-result').isVisible(), false);
            await PAGE.waitForSelector('#match-result:not([hidden])');
            assert.equal(await PAGE.locator('#final-player-health').textContent(), '0');
            assert.equal(await PAGE.locator('#final-opponent-health').textContent(), '200');
            await checkMenuSuppressed(PAGE, '#match-result');
            await checkMenuSuppressed(PAGE, '#restart-match');
            await press('#restart-match');
            await PAGE.waitForSelector('canvas[data-player-health="200"][data-opponent-health="200"]');
            await leaveGame();
            await PAGE.goBack();
            await PAGE.waitForSelector('body[data-screen="match"] canvas[data-player-health="200"]');
        } else {
            await leaveGame();
        }
        assert.deepEqual(ERRORS, []);
        console.log(MOBILE ? 'touch passed' : 'keyboard and mouse passed');
        await PAGE.close();
    }
} finally {
    await BROWSER.close();
}
