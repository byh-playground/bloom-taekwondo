import assert from 'node:assert/strict';
import { peerPage } from './online-fixture.mjs';
import { signal, delayNetwork } from './duel-network.mjs';
import { chromium } from 'playwright';
for (const rtt of [0, 50, 100, 200]) await exercise(rtt === 50 || rtt === 200, rtt);
async function exercise(invite, rtt) {
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        args: [
            '--enable-unsafe-swiftshader',
            '--allow-loopback-in-peer-connection',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
        ],
    });
    const errors = [];
    const url = 'http://127.0.0.1/sword/';
    try {
        const pages = await Promise.all(
            [false, true].map(async (mobile) => {
                const page = await peerPage(browser, mobile, signal, errors);
                page.setDefaultTimeout(35000);
                await page.setViewportSize({ width: 600, height: 340 });
                page.on('console', (m) => {
                    if (m.type() === 'error') console.log(m.text().slice(0, 160));
                });
                await page.route('http://127.0.0.1/sword/**', (route) =>
                    route.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
                );
                page.on('pageerror', (e) => console.error(e.message.slice(0, 220)));
                await page.addInitScript(delayNetwork, rtt);
                await page.addInitScript(() => {
                    window.responses = [];
                    window.actions = [];
                    window.events = [];

                    const Base = Worker;
                    window.Worker = class extends Base {
                        postMessage(data, ...rest) {
                            if (data.type === 'blade' && ['light', 'heavy'].includes(data.value.kind))
                                window.actions.push(data.value.kind);
                            if (data.type === 'blade' && data.value.kind === 'heavy')
                                window.clicked = performance.now();
                            return super.postMessage(data, ...rest);
                        }
                        constructor(...args) {
                            super(...args);
                            this.addEventListener('message', ({ data }) => {
                                if (!data.local || document.body.dataset.screen !== 'play') return;
                                window.frameState = data.local;
                                if (data.local.phase && window.clicked) {
                                    window.responses.push(Math.round(performance.now() - window.clicked));
                                    window.clicked = 0;
                                }
                                for (const f of data.confirmed ?? []) {
                                    if (!f.result || f.result.seat !== undefined || f.result.id === window.lastEvent)
                                        continue;
                                    window.lastEvent = f.result.id;
                                    window.events.push([f.tick, f.result.label, f.cut?.part ?? null]);
                                }
                                if (data.local.phase === 'swing') window.swung = true;
                                if (window.advancing) {
                                    const [a, b] = data.local.players.map((p) => p[0][0]);
                                    if (Math.hypot(a.x - b.x, a.z - b.z) < 1.42) {
                                        window.advancing = false;
                                        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
                                    }
                                }
                            });
                        }
                    };
                });
                await page.goto(url);
                await page.waitForFunction(() => !document.getElementById('match-start').disabled);
                return page;
            }),
        );
        const [a, b] = pages;
        async function play(page, label) {
            await page.getByRole('button', { name: label, exact: true }).click();
        }
        const all = async (fn) => Promise.all(pages.map(fn));
        if (invite) {
            await play(a, '온라인 1대1');
            await play(a, '친구 초대');
            const link = await a.locator('#content input').inputValue();
            await b.goto(link);
            await b.reload();
            await play(b, '입장');
        } else {
            for (const page of pages) {
                await play(page, '온라인 1대1');
                await play(page, '공개 매칭');
            }
        }

        await all((p) =>
            p.waitForFunction(
                () =>
                    window.connectedPeer() >= 0 &&
                    document.body.dataset.screen === 'play' &&
                    window.frameState?.opponent,
            ),
        );
        console.log(
            invite ? 'Invitation connected' : 'Public match connected',
            await all((p) => p.evaluate(() => document.body.dataset.mode)),
        );
        assert.equal(await b.locator('#attacks').count(), 0);
        const session = await b.context().newCDPSession(b);
        const touch = (type, x, y) =>
            session.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y, id: 1 }] : [] });
        await touch('touchStart', 490, 102);
        await b.waitForFunction(() => window.actions.includes('heavy'));
        await touch('touchEnd');
        assert.deepEqual(await b.evaluate(() => window.actions), ['heavy']);
        await b.waitForFunction(() => window.swung && !window.frameState.phase);
        console.log('Touch attack received');
        await a.mouse.move(570, 166);
        await a.evaluate(() => {
            window.advancing = true;
        });
        await a.keyboard.down('w');
        await a.waitForFunction(() => !window.advancing);
        await a.keyboard.up('w');
        await b.waitForTimeout(600);
        await b.touchscreen.tap(251, 174);
        await b.waitForFunction(() => !window.frameState.outside);
        await b.waitForTimeout(500);
        await a.mouse.click(560, 166, { button: 'right' });
        await a.waitForTimeout(1400);
        await all((p) => p.waitForFunction(() => window.events.some((e) => /막기|방어|쳐내기/.test(e[1]))));
        assert.deepEqual(await b.evaluate(() => window.actions), ['heavy']);
        await touch('touchStart', 251, 174);
        await touch('touchMove', 490, 102);
        await touch('touchEnd');
        await b.waitForFunction(() => window.frameState.outside);
        await b.waitForTimeout(350);
        for (let i = 0; i < 7; i++) {
            if (await a.evaluate(() => !!window.frameState.cut)) break;
            await a.mouse.click(i % 2 ? 55 : 560, 166, { button: 'right' });
            await a.waitForTimeout(1150);
            console.log(
                await a.evaluate(() => [
                    window.frameState.tick,
                    window.frameState.result?.label,
                    window.frameState.players.map((p) => p[0][0].x),
                ]),
            );
        }
        await all((p) => p.waitForFunction(() => document.body.dataset.screen === 'result'));
        const result = await all((p) =>
            p.evaluate(() => [
                window.frameState.tick,
                window.frameState.cut.victim,
                window.frameState.score,
                document.querySelector('#heading').textContent,
            ]),
        );
        const evidence = await all((p) =>
            p.evaluate(() => ({
                events: window.events,
                ms: window.responses,
                rollbacks: window.frameState.net.rollbacks,
            })),
        );
        console.log('RTT', rtt, JSON.stringify(evidence), result);
        for (const side of evidence) {
            assert.ok(side.ms.length);
            assert.ok(side.events.some((e) => /방어|막기|쳐내기/.test(e[1])));
            assert.notEqual(side.events.at(-1)[2], null);
        }
        assert.deepEqual(...evidence.map((side) => side.events.map(([tick, , part]) => [tick, part])));
        assert.equal(result[0][0], result[1][0]);
        assert.equal(result[0][1], 1 - result[1][1]);
        assert.deepEqual(result[0][2], result[1][2].reverse());
        await play(a, '결정타 다시 보기');
        await play(a, '시점 변경');
        await play(a, '결과 보기');
        await all((p) => play(p, '재대결'));
        await all((p) =>
            p.waitForFunction(
                () =>
                    document.body.dataset.screen === 'play' &&
                    !window.frameState.cut &&
                    window.frameState.score.join() === '0,0',
            ),
        );
        assert.deepEqual(errors, []);
        console.log('Rematch passed');
    } catch (error) {
        for (let page of browser.contexts().flatMap((c) => c.pages()))
            console.log(
                await page.evaluate(() => [
                    window.connectedPeer(),
                    document.body.dataset.mode,
                    document.querySelector('#panel').innerText,
                    window.frameState?.tick,
                    window.frameState?.result?.label,
                ]),
            );
        throw error;
    } finally {
        await browser.close();
    }
}
