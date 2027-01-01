import assert from 'node:assert/strict';
import { localRelay, peerPage } from './online-fixture.mjs';
const relay = localRelay();
const joins = [],
    waiting = new Map();
const send = (ws, frame) => ws.send(JSON.stringify(frame));
function signal(ws) {
    if (new URL(ws.url()).pathname !== '/matchmaking') return relay(ws);
    let assignment;
    const cancel = () => waiting.delete(ws);
    ws.onClose(cancel);
    ws.onMessage((payload) => {
        const msg = JSON.parse(payload);
        if (msg.type === 'cancel') return cancel();
        if (msg.type === 'accept') {
            assert.equal(assignment.id, msg.matchId);
            assignment.accepted.add(ws);
            if (assignment.accepted.size === 2)
                for (const socket of assignment.accepted) send(socket, { type: 'start', matchId: assignment.id });
            return;
        }
        assert.equal(msg.type, 'join');
        assert.equal(msg.gameCode, 'taekwondo');
        assert.equal(msg.mode, 'sword');
        joins.push(msg.mode);
        send(ws, { type: 'queued' });
        const key = JSON.stringify([msg.gameCode, msg.version, msg.mode]);
        const peer = [...waiting.values()].find((entry) => entry.key === key);
        const pair = (match, role) => {
            assignment = match;
            send(ws, {
                type: 'matched',
                matchId: match.id,
                roomCode: '7421',
                namespace: msg.gameCode + ':match:' + match.id,
                role,
            });
        };
        if (!peer) return waiting.set(ws, { key, pair, ws });
        waiting.delete(peer.ws);
        const match = { id: 'test-' + joins.length, accepted: new Set() };
        peer.pair(match, 'host');
        pair(match, 'join');
    });
}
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
                await page.addInitScript((rtt) => {
                    const raw = RTCDataChannel.prototype.send;
                    if (rtt)
                        RTCDataChannel.prototype.send = function (bytes) {
                            const copy = bytes.slice(0);
                            setTimeout(() => {
                                if (this.readyState === 'open') raw.call(this, copy);
                            }, rtt / 2);
                        };
                    window.responses = [];
                    window.events = [];

                    const Base = Worker;
                    window.Worker = class extends Base {
                        postMessage(data, ...rest) {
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
                                    if (f.result && f.result.id > window.events.length)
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
                }, rtt);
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
        await b.waitForSelector('#heavy:disabled');
        assert.equal(await b.isDisabled('#light'), true);
        await b.touchscreen.tap(490, 102);
        await b.locator('#heavy').tap();
        await b.waitForFunction(() => window.swung && !window.frameState.phase);
        console.log('Touch attack received');
        await a.mouse.move(570, 166);
        await a.evaluate(() => {
            window.advancing = true;
        });
        await a.keyboard.down('w');
        await a.waitForFunction(() => !window.advancing);
        await a.keyboard.up('w');
        await b.touchscreen.tap(222, 173);
        await b.waitForFunction(() => !window.frameState.outside);
        await b.waitForTimeout(500);
        await a.mouse.click(560, 166, { button: 'right' });
        await a.waitForTimeout(1400);
        console.log(
            'guard',
            await all((p) =>
                p.evaluate(() => [
                    window.events,
                    window.frameState.pose,
                    window.frameState.players.map((p) => p[0][0]),
                ]),
            ),
        );
        await b.touchscreen.tap(490, 102);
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
