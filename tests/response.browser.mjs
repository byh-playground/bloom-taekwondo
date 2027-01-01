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
function observe() {
    window.results = [];
    const Base = Worker;
    window.Worker = class extends Base {
        postMessage(data, ...args) {
            if (
                (data.type === 'blade' && data.value.kind === 'light') ||
                (data.command?.type === 'online-input' && data.command.command?.attack)
            ) {
                window.pending = { start: performance.now() };
                window.results.push(window.pending);
            }
            return super.postMessage(data, ...args);
        }
        constructor(...args) {
            super(...args);
            this.addEventListener('message', ({ data }) => {
                const frame = data.local ?? data.event?.metadata;
                if (!frame?.net) return;
                window.net = frame.net;
                const self = document.body.dataset.seat === 'red' ? frame.opponent : frame;
                window.active = self.phase;
                if (window.pending && self.phase) {
                    const row = window.pending;
                    row.ms = performance.now() - row.start;
                    window.pending = null;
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
            page.setDefaultTimeout(35000);
            await page.setViewportSize({ width: 600, height: 340 });
            await page.addInitScript(delayNetwork, rtt);
            await page.addInitScript(observe);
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
        for (let i = 0; i < 20; i++) {
            await both((p) => p.mouse.click(sword ? 560 : 423, 165));
            await pages[0].waitForTimeout(820 + (i % 4) * 17);
        }
        for (const p of pages) {
            const result = await p.evaluate(() => ({
                role: document.body.dataset.seat || document.body.dataset.mode,
                net: window.net,
                rows: window.results,
            }));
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
                    prediction: stats('ms'),
                    raf: stats('raf'),
                    sent: result.rows.length,
                    net: result.net,
                }),
            );
            assert.ok(stats('ms')[0] > 0);
        }
        assert.deepEqual(errors, []);
    } finally {
        await both((p) => p.context().close());
    }
}
try {
    for (const game of ['sword', 'tkd']) for (const rtt of [0, 50, 100, 200]) await match(game, rtt);
} finally {
    await browser.close();
}
