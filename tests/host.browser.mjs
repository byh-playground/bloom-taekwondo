import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { holdPresentation } from './presentation-fixture.mjs';
const browser = await chromium.launch({
    args: ['--disable-webgl'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
    const site = process.env.SITE;
    const portable = pathToFileURL('portable.html').href;
    const scenarios = [
        ...(site
            ? [
                  { label: 'transfer', url: site, mobile: false },
                  { label: 'shared', url: site + '?isolation=shared', mobile: true },
              ]
            : []),
        { label: 'inline', url: site || portable, mobile: true, fallback: true },
        { label: 'portable', url: portable, mobile: false },
    ];
    if (site) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
            await page.addInitScript(() => {
                const NativeWorker = window.Worker;
                let hidden = false;
                Object.defineProperty(document, 'hidden', { get: () => hidden });
                window.hideDuringLoad = () => {
                    hidden = true;
                    document.dispatchEvent(new Event('visibilitychange'));
                };
                window.revealAfterLoad = () => {
                    hidden = false;
                    document.dispatchEvent(new Event('visibilitychange'));
                };
                window.__localClocks = [];
                window.Worker = class extends NativeWorker {
                    constructor(...args) {
                        super(...args);
                        const holdReady = (event) => {
                            if (event.data?.kind !== 'ready') return;
                            event.stopImmediatePropagation();
                            this.removeEventListener('message', holdReady);
                            window.releaseHost = () =>
                                this.dispatchEvent(new MessageEvent('message', { data: event.data }));
                        };
                        this.addEventListener('message', holdReady);
                        this.addEventListener('message', ({ data }) => {
                            if (data.event?.type === 'pose-published' && data.event.context.type === 'local')
                                window.__localClocks.push(data.event.metadata.clock);
                        });
                    }
                };
            });
            await page.goto(site);
            await page.waitForFunction(() => !!window.releaseHost);
            await page.locator('#practice-start').tap();
            await page.evaluate(() => window.hideDuringLoad());
            await page.evaluate(() => window.releaseHost());
            await page.waitForFunction(() => window.__localClocks.length > 0);
            await page.waitForSelector('#pause-panel:not([hidden])');
            const frozen = await page.evaluate(() => window.__localClocks.at(-1));
            await page.waitForTimeout(450);
            assert.equal(
                await page.evaluate(() => window.__localClocks.at(-1)),
                frozen,
                'hidden startup does not tick',
            );
            await page.evaluate(() => window.revealAfterLoad());
            await page.locator('#resume').tap();
            const resumed = await page.waitForFunction(
                (clock) => window.__localClocks.find((t) => t > clock) || false,
                frozen,
                { polling: 20 },
            );
            assert.ok((await resumed.jsonValue()) - frozen <= 0.11, 'resume does not catch up hidden duration');
            await page.touchscreen.tap(252, 416);
            await page.waitForFunction(() => document.querySelector('#hits').textContent === '01');
            console.log('Actual delayed host start hidden/paused lifecycle and fresh touch passed');
        } finally {
            await page.close();
        }
    }
    if (site) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
        try {
            await page.addInitScript(() => {
                const NativeWorker = window.Worker;
                let practiceEpoch,
                    held = false;
                window.__practiceClocks = [];
                window.__admitCount = 0;
                window.__preAdmissionInputs = 0;
                window.__attackCount = 0;
                window.Worker = class extends NativeWorker {
                    constructor(...args) {
                        super(...args);
                        this.addEventListener('message', (event) => {
                            const pose = event.data.event;
                            if (pose?.type !== 'pose-published' || pose.context.epoch !== practiceEpoch) return;
                            if (event.isTrusted) window.__practiceClocks.push(pose.metadata.clock);
                            if (held) return;
                            held = true;
                            event.stopImmediatePropagation();
                            window.releaseFirstPose = () =>
                                this.dispatchEvent(new MessageEvent('message', { data: event.data }));
                        });
                    }
                    postMessage(message, ...args) {
                        const command = message.command;
                        if (command?.type === 'local-start' && command.mode === 'practice')
                            practiceEpoch = command.epoch;
                        if (command?.type === 'local-admit' && command.epoch === practiceEpoch) window.__admitCount++;
                        if (command?.type === 'local-input' && command.epoch === practiceEpoch && !window.__admitCount)
                            window.__preAdmissionInputs++;
                        if (
                            command?.type === 'local-input' &&
                            command.epoch === practiceEpoch &&
                            command.command.attack
                        )
                            window.__attackCount++;
                        return super.postMessage(message, ...args);
                    }
                };
            });
            await page.goto(site);
            await page.locator('#practice-start').tap();
            await page.waitForFunction(() => !!window.releaseFirstPose, null, { polling: 20 });
            assert.equal(await page.evaluate(() => document.querySelector('canvas').inert), true);
            await page.touchscreen.tap(252, 416); // still not a visible interactive scene
            await page.waitForTimeout(450);
            assert.deepEqual(
                await page.evaluate(() => ({
                    clocks: window.__practiceClocks,
                    admit: window.__admitCount,
                    attacks: window.__attackCount,
                })),
                { clocks: [1 / 60], admit: 0, attacks: 0 },
            );
            await page.evaluate(() => window.releaseFirstPose());
            await page.waitForFunction(
                () => window.__admitCount === 1 && !document.querySelector('canvas').inert,
                null,
                { polling: 20 },
            );
            await page.touchscreen.tap(252, 416);
            await page.waitForFunction(() => document.querySelector('#hits').textContent === '01');
            const witness = await page.evaluate(() => ({
                clocks: window.__practiceClocks,
                admit: window.__admitCount,
                attacks: window.__attackCount,
            }));
            assert.ok(
                witness.clocks[1] - witness.clocks[0] <= 0.11,
                'first admission cannot catch up unseen match time',
            );
            assert.equal(witness.admit, 1);
            assert.equal(
                await page.evaluate(() => window.__preAdmissionInputs),
                0,
                'no loading input ahead of the first tap',
            );
            assert.equal(witness.attacks, 1);
            console.log(
                'Actual first pose held: local clock frozen, no loading edge replay, one admission then fresh touch hit',
            );
        } finally {
            await page.close();
        }
    }
    for (const { label, url, mobile, fallback } of scenarios) {
        const page = await browser.newPage({
            viewport: mobile ? { width: 390, height: 844 } : { width: 960, height: 600 },
            hasTouch: mobile,
        });
        const errors = [],
            diagnostics = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => diagnostics.push(m.text()));
        if (fallback)
            await page.addInitScript(() => {
                window.Worker = undefined;
                const post = MessagePort.prototype.postMessage;
                const fill = CanvasRenderingContext2D.prototype.fillRect;
                window.__yieldProbe = { attackSent: false, ackHeld: false, draws: 0 };
                MessagePort.prototype.postMessage = function (data, ...args) {
                    const probe = window.__yieldProbe;
                    if (data.command?.type === 'local-input' && data.command.command.attack) probe.attackSent = true;
                    if (
                        probe.attackSent &&
                        !probe.ackHeld &&
                        data.event?.type === 'local-ack' &&
                        data.event.lane === 'edge'
                    ) {
                        probe.ackHeld = true;
                        window.releaseEdgeAck = () => post.call(this, data, ...args);
                        return;
                    }
                    return post.call(this, data, ...args);
                };
                CanvasRenderingContext2D.prototype.fillRect = function (...args) {
                    if (window.__yieldProbe.ackHeld && this.canvas === document.querySelector('canvas'))
                        window.__yieldProbe.draws++;
                    return fill.apply(this, args);
                };
            });
        try {
            await page.goto(url);
            await page.locator('#practice-start')[mobile ? 'tap' : 'click']();
            await page.waitForSelector('canvas[data-simulation-mode][data-last-id="0"]');
            const mode = await page.locator('#arena').getAttribute('data-simulation-mode');
            if (label === 'portable') {
                assert.ok(['transfer', 'inline'].includes(mode));
            } else assert.equal(mode, label);
            if (mode === 'inline') assert.ok(diagnostics.some((m) => m.includes('downgraded to inline')));
            // Real normal startup/first paint is required in every adapter.
            const visible = await page.evaluate(() => {
                const c = document.querySelector('canvas');
                return { pixels: c.width * c.height, inert: c.inert, renderer: c.dataset.renderer };
            });
            assert.ok(visible.pixels > 0 && !visible.inert && visible.renderer === 'canvas');
            // Inline is genuinely the same thread as the software renderer.
            // Qualify input/physics liveness with draws held: real observed
            // normal software transport can exceed the unchanged 150 ms TTL.
            let holdingDraw = mode === 'inline';
            if (holdingDraw) await holdPresentation(page);
            try {
                if (mobile) await page.touchscreen.tap(252, 416);
                else await page.mouse.click(561, 291);
                if (label === 'inline') {
                    await page.waitForFunction(() => window.__yieldProbe.ackHeld, null, { polling: 20 });
                    await page.evaluate(() => window.resumeRender());
                    holdingDraw = false;
                    // ACK is deliberately retained after actual consume. One
                    // skip must not prevent subsequent genuine canvas draws.
                    await page.waitForFunction(() => window.__yieldProbe.draws > 0, null, { polling: 20 });
                    await page.evaluate(() => window.releaseEdgeAck());
                    console.log('Inline discrete ACK held: normal visual presentation resumes before ACK release');
                }
                await page.waitForFunction(() => document.querySelector('#hits').textContent === '01', null, {
                    polling: 20,
                });
            } finally {
                if (holdingDraw) await page.evaluate(() => window.resumeRender());
            }
            for (const selector of ['#game-menu', '#pause-home', '#practice-start']) {
                await page.locator(selector)[mobile ? 'tap' : 'click']();
            }
            await page.waitForSelector('canvas[data-last-id="0"]');
            assert.deepEqual(errors, []);
            console.log(
                'Actual practice host adapter',
                label,
                mode,
                mode === 'inline' ? 'normal paint + draw-held hit/re-entry passed' : 'normal hit/re-entry passed',
            );
        } finally {
            await page.close();
        }
    }
} finally {
    await browser.close();
}
