import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const BROWSER = await chromium.launch({
    args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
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
                    message.kind === 'command' && message.command?.type === 'local-frame' && message.command.command;
                if (window.delayNextAttack && input?.attack && Number.isFinite(input.sentAtMs)) {
                    window.delayNextAttack = false;
                    const reply = ({ data }) => {
                        if (data.kind !== 'event' || data.event?.type !== 'pose-published') return;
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
        assert.equal(await TRANSPORT.locator('canvas').getAttribute('data-last-id'), '1');
        await TRANSPORT.close();
        console.log(MOBILE ? 'touch transport expiry passed' : 'mouse transport expiry passed');

        const PAGE = await BROWSER.newPage({ viewport, hasTouch: MOBILE });
        await PAGE.clock.install();
        // Playwright advances the document's send interval virtually, but the
        // dedicated Worker uses real time. Calibrate every packet timestamp
        // to native wall time so transit *deltas* are measured in one domain
        // while the controlled send interval remains virtual. Do not replace
        // packet age, transport delay, physics phase or the real input route.
        // The preceding unmocked test verifies actual transport age and expiry.
        await PAGE.addInitScript(() => {
            const send = Worker.prototype.postMessage;
            window.__localInputTrace = [];
            Worker.prototype.postMessage = function (message, ...args) {
                if (
                    message.kind === 'command' &&
                    message.command?.type === 'local-frame' &&
                    message.command.command.attack
                ) {
                    const command = message.command.command;
                    const trace = {
                        kind: command.attack.kind,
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
                if (
                    message.kind === 'command' &&
                    message.command?.type === 'local-frame' &&
                    Number.isFinite(message.command.command.sentAtMs)
                ) {
                    message.command.command = {
                        ...message.command.command,
                        sentAtMs: Date.prototype.constructor.now(),
                    };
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
        for (const name of ['앞차기', '돌려차기', '옆차기', '내려차기']) {
            await PAGE.locator('#show')[MOBILE ? 'tap' : 'click']();
            await PAGE.waitForFunction((label) => document.querySelector('canvas').dataset.demo === label, name);
            await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.demo === '');
        }
        // Rapid input at the beginning of a kick must expire before the
        // recovery window, including clicks while the Worker is busy.
        await PAGE.clock.pauseAt(new Date((await PAGE.evaluate(() => Date.now())) + 1000));
        const attack = async (heavy = false) => {
            if (MOBILE) {
                if (heavy) await PAGE.locator('#attack-heavy').tap();
                else await PAGE.touchscreen.tap(252, 416);
            } else await PAGE.mouse.click(561, 291, { button: heavy ? 'right' : 'left' });
        };
        await attack();
        for (let i = 0; i < 60 && (await PAGE.locator('canvas').getAttribute('data-last-id')) !== '1'; i++) {
            await PAGE.clock.runFor(17);
            await PAGE.waitForTimeout(25);
        }
        assert.equal(await PAGE.locator('canvas').getAttribute('data-last-id'), '1');
        assert.ok(Number(await PAGE.locator('canvas').getAttribute('data-phase')) < 0.25);
        for (let i = 0; i < 8; i++) await attack(i % 2 === 1);
        await PAGE.clock.resume();
        await PAGE.waitForSelector('canvas[data-phase="0"][data-queued="false"]');
        await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.combo === '');
        assert.equal(await PAGE.locator('canvas').getAttribute('data-last-id'), '1');
        await PAGE.locator('#reset')[MOBILE ? 'tap' : 'click']();
        await PAGE.waitForSelector('canvas[data-last-id="0"]');
        assert.equal(await PAGE.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        // A fresh real click after reset must reach the idle Worker even if
        // rendering is throttled for longer than the 150 ms input lifetime.
        // This suspends only RAF callbacks, not DOM events or Worker replies.
        await PAGE.evaluate(() => {
            const schedule = window.requestAnimationFrame.bind(window);
            const held = [];
            let blocked = true;
            window.requestAnimationFrame = (callback) =>
                schedule((time) => {
                    if (blocked) held.push(callback);
                    else callback(time);
                });
            window.resumeRender = () => {
                blocked = false;
                window.requestAnimationFrame = schedule;
                for (const callback of held) schedule(callback);
                delete window.resumeRender;
            };
        });
        try {
            await PAGE.waitForTimeout(250);
            await attack();
            await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.lastId === '1', null, {
                polling: 20,
            });
            await PAGE.waitForTimeout(200);
        } finally {
            await PAGE.evaluate(() => window.resumeRender());
        }
        await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '01');
        assert.equal(await PAGE.locator('canvas').getAttribute('data-last-id'), '1');
        if (MOBILE) {
            await PAGE.locator('#push').tap();
        } else {
            await PAGE.keyboard.press('q');
        }
        await PAGE.waitForSelector('canvas[data-push="true"]');
        await PAGE.waitForSelector('canvas[data-down="true"]');
        await PAGE.waitForSelector('canvas[data-recovery=""][data-down="false"]');
        await PAGE.locator('#reset')[MOBILE ? 'tap' : 'click']();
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
            await PAGE.keyboard.press('r');
            await PAGE.waitForSelector('canvas[data-x][data-jumps="0"]');
            await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '00');
            // Space plus one aimed click describes one airborne maneuver.
            // Keep the reset stance stable while those genuine DOM inputs
            // arrive; software-rendering time must not select a jump phase.
            await PAGE.clock.pauseAt(new Date((await PAGE.evaluate(() => Date.now())) + 1000));
            await PAGE.keyboard.press('Space');
            await PAGE.mouse.click(561, 232);
            let airContact = false;
            for (let i = 0; i < 120 && !airContact; i++) {
                await PAGE.clock.runFor(17);
                await PAGE.waitForTimeout(25);
                airContact = await PAGE.evaluate(
                    () =>
                        document.querySelector('#hits').textContent === '01' &&
                        document.querySelector('#result').textContent.includes('공중'),
                );
            }
            const airState = await PAGE.evaluate(() => ({
                ...document.querySelector('canvas').dataset,
                hits: document.querySelector('#hits').textContent,
                action: document.querySelector('#result').textContent,
            }));
            await PAGE.clock.resume();
            assert.ok(airContact, JSON.stringify(airState));
        } else {
            await PAGE.locator('#jump').tap();
        }
        await PAGE.waitForSelector('canvas[data-jumps="1"][data-height="0.000"]');
        if (!MOBILE) {
            await PAGE.keyboard.press('r');
            await PAGE.waitForSelector('canvas[data-jumps="0"]');
            await PAGE.keyboard.press('e');
            await PAGE.waitForSelector('canvas[data-down="true"]');
            await PAGE.waitForSelector('canvas[data-recovery=""]');
            // Return to range manually after knockback, just as in a duel.
            assert.ok(Number(await PAGE.locator('canvas').getAttribute('data-x')) < -0.7);
            await PAGE.keyboard.down('d');
            await PAGE.waitForFunction(() => Number(document.querySelector('canvas').dataset.x) > -0.85);
            await PAGE.keyboard.up('d');
        }
        // Main -> actual collision -> health loss and physical fall -> pause/retry -> KO.
        const press = (selector) => PAGE.locator(selector)[MOBILE ? 'tap' : 'click']();
        await press('#home');
        // Hold the browser clock at the opening stance while Playwright reads
        // the projected target and sends a real click/tap. CI render speed must
        // not choose which phase of the moving guard the scenario exercises.
        await PAGE.clock.pauseAt(new Date((await PAGE.evaluate(() => Date.now())) + 1500));
        await press('#match-start');
        const opening = PAGE.locator('canvas[data-match-phase="fighting"][data-opponent-x]');
        for (let i = 0; i < 60 && !(await opening.count()); i++) {
            await PAGE.clock.runFor(17);
            await PAGE.waitForTimeout(25);
        }
        assert.equal(await opening.count(), 1);
        assert.equal(await PAGE.locator('#show').isVisible(), false);
        assert.equal(await PAGE.locator('#push').isVisible(), false);
        assert.equal(await PAGE.locator('#player-health').textContent(), '100');
        assert.equal(await PAGE.locator('#opponent-health').textContent(), '100');
        const [x, y] = await opening.evaluate((el) => [Number(el.dataset.opponentX), Number(el.dataset.opponentY)]);
        if (MOBILE) await PAGE.touchscreen.tap(x, y);
        else await PAGE.mouse.click(x, y);
        await PAGE.clock.resume();
        try {
            await PAGE.waitForFunction(() => Number(document.querySelector('#opponent-health').textContent) < 100);
        } catch (error) {
            console.log(
                'First scoring failure receipt',
                JSON.stringify(
                    await PAGE.evaluate(() => ({
                        input: window.__localInputTrace.slice(-3),
                        pose: { ...document.querySelector('canvas').dataset },
                    })),
                ),
                'page errors',
                ERRORS,
            );
            throw error;
        }
        const firstPoise = Number(await opening.getAttribute('data-target-poise'));
        assert.ok(firstPoise > 0 && firstPoise < 32);
        assert.equal(await opening.getAttribute('data-target-poise-broken'), 'false');
        // Advance at a controlled frame cadence so slow software rendering
        // cannot age the click before a Worker request. A distinct click is
        // made at the end of the first kick, within the combo window.
        await PAGE.clock.pauseAt(new Date((await PAGE.evaluate(() => Date.now())) + 500));
        for (let i = 0; i < 80 && Number(await opening.getAttribute('data-phase')) !== 0; i++) {
            await PAGE.clock.runFor(17);
            await PAGE.waitForTimeout(40);
        }
        assert.equal(Number(await opening.getAttribute('data-phase')), 0);
        if (MOBILE) await PAGE.locator('#attack-heavy').tap();
        else await PAGE.mouse.click(x, y, { button: 'right' });
        for (let i = 0; i < 80 && (await opening.getAttribute('data-last-kind')) !== 'heavy'; i++) {
            await PAGE.clock.runFor(17);
            await PAGE.waitForTimeout(40);
        }
        assert.equal(await opening.getAttribute('data-last-kind'), 'heavy');
        await PAGE.clock.resume();
        assert.equal(await PAGE.locator('#combo').isVisible(), true);
        await press('#pause');
        await PAGE.waitForTimeout(100);
        const time = await PAGE.locator('#match-time').textContent();
        await PAGE.waitForTimeout(1100);
        assert.equal(await PAGE.locator('#match-time').textContent(), time);
        await press('#resume');
        await PAGE.waitForSelector('canvas[data-opponent-recovery=""]');
        await press('#reset');
        await PAGE.waitForSelector('canvas[data-player-health="100"][data-opponent-health="100"]');
        if (!MOBILE) {
            await PAGE.waitForSelector('#match-result:not([hidden])', { timeout: 120_000 });
            await PAGE.waitForSelector('#match-result:not([hidden])');
            assert.ok(Number(await PAGE.locator('#final-player-health').textContent()) < 100);
            assert.equal(await PAGE.locator('#final-opponent-health').textContent(), '100');
            await press('#restart-match');
            await PAGE.waitForSelector('canvas[data-player-health="100"][data-opponent-health="100"]');
            await press('#home');
            await PAGE.waitForSelector('#main-menu');
            await PAGE.goBack();
            await PAGE.waitForSelector('body[data-screen="match"] canvas[data-player-health="100"]');
        } else {
            await press('#home');
            await PAGE.waitForSelector('#main-menu');
        }
        assert.deepEqual(ERRORS, []);
        console.log(MOBILE ? 'touch passed' : 'keyboard and mouse passed');
        await PAGE.close();
    }
} finally {
    await BROWSER.close();
}
