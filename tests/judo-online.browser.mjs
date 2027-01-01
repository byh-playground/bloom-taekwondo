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
        assert.equal(msg.mode, 'judo');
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

// Replace the matchmaking assignment and Nostr relay only. Peers connect
// through the real RTC channel and run the built GameKit rollback Worker.
function observe(rtt) {
    const send = RTCDataChannel.prototype.send;
    if (rtt)
        RTCDataChannel.prototype.send = function (bytes) {
            const copy = bytes.slice(0);
            setTimeout(() => {
                if (this.readyState === 'open') send.call(this, copy);
            }, rtt / 2);
        };
    const WorkerBase = window.Worker;
    window.Worker = class extends WorkerBase {
        constructor(...args) {
            super(...args);
            this.addEventListener('message', ({ data }) => {
                if (data.local?.net) {
                    window.frame = data.local;
                    window.roundEpoch = data.epoch;
                }
            });
        }
    };
}

async function exercise(invite) {
    const rtt = invite ? 0 : 120;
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
    const url = 'http://127.0.0.1/judo/';
    try {
        const pages = await Promise.all(
            [false, true].map(async (mobile) => {
                const page = await peerPage(browser, mobile, signal, errors);
                page.setDefaultTimeout(35000);
                await page.setViewportSize({ width: 640, height: 360 });
                await page.route(url + '**', (r) =>
                    r.fulfill({ path: 'site/judo/index.html', contentType: 'text/html; charset=utf-8' }),
                );
                await page.route('**/matchmaking/status?**', (r) =>
                    r.fulfill({ json: { waiting: false }, headers: { 'Access-Control-Allow-Origin': '*' } }),
                );
                await page.addInitScript(observe, rtt);
                await page.goto(url);
                await page.waitForSelector('#match-start:enabled');
                return page;
            }),
        );
        const [a, b] = pages;
        const both = (fn) => Promise.all(pages.map(fn));
        await a.click('#online');
        if (invite) {
            await a.click('#friend');
            const href = await a.locator('#invite-url').inputValue();
            assert.equal(new URL(href).pathname, '/judo/');
            assert.match(new URL(href).hash, /^#invite=taekwondo~[^~]+~judo~/);
            // Open as a fresh document, as when following a shared link.
            await b.goto('about:blank');
            await b.goto(href);
        } else {
            await a.click('#public');
            await a.click('#cancel');
            await a.click('#online');
            await a.click('#public');
            await b.click('#online');
            await b.click('#public');
        }
        await both((p) =>
            p.waitForFunction(
                () =>
                    window.connectedPeer() >= 0 &&
                    window.frame?.net.confirmed >= 5 &&
                    document.body.dataset.mode === 'online',
            ),
        );
        const initial = await both((p) => p.evaluate(() => window.frame.player.root.x));
        assert.ok(
            initial.every((x) => x < -0.4),
            'both players start on their own left',
        );
        await a.keyboard.down('d');
        await b.waitForFunction(() => window.frame.opponent.root.x < 0.4);
        await a.keyboard.up('d');
        await b.locator('#turn').tap();
        await both((p) => p.waitForFunction(() => window.frame.net.confirmed > 35));
        const network = await both((p) => p.evaluate(() => window.frame.net));
        console.log(invite ? 'invite' : 'public', rtt, network);
        if (rtt)
            assert.ok(
                network.some((n) => n.rollbacks > 0),
                'late changes should require rollback',
            );
        await a.click('#menu');
        await a.waitForSelector('#restart', { state: 'hidden' });
        const tick = await a.evaluate(() => window.frame.net.confirmed);
        await a.waitForFunction((t) => window.frame.net.confirmed > t + 3, tick);
        await a.click('#resume');
        if (!invite) {
            await both((p) => p.waitForSelector('#again', { timeout: 110000 }));
            const [first, second] = await both((p) =>
                p.evaluate(() => {
                    const { score, tick, result, ended } = window.frame;
                    return { score, tick, result, ended };
                }),
            );
            console.log('confirmed results', first, second);
            assert.ok(first.ended && second.ended);
            assert.equal(first.tick, second.tick);
            assert.deepEqual(first.score, second.score.slice().reverse());
            assert.equal(first.result, { win: 'loss', loss: 'win', draw: 'draw' }[second.result]);
            await both(async (p) => {
                const epoch = await p.evaluate(() => window.roundEpoch);
                await p.click('#again');
                await p.waitForFunction(
                    (previous) =>
                        window.roundEpoch !== previous && !window.frame.ended && window.frame.net.confirmed > 3,
                    epoch,
                );
                assert.deepEqual(await p.evaluate(() => window.frame.score), [0, 0]);
            });
            console.log('rematch passed');
        }
        await a.click('#menu');
        await a.click('#home');
        await a.waitForSelector('#match-start:enabled');
        assert.deepEqual(errors, []);
    } catch (e) {
        for (const p of browser.contexts().flatMap((c) => c.pages()))
            console.log(
                await p.evaluate(() => [
                    document.body.dataset.mode,
                    document.querySelector('#panel')?.innerText,
                    window.connectedPeer?.(),
                    window.frame?.net,
                ]),
            );
        console.log(errors);
        throw e;
    } finally {
        await browser.close();
    }
}
if (process.argv[2] !== 'public') await exercise(true);
if (process.argv[2] !== 'invite') await exercise(false);
