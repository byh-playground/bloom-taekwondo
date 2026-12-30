import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Node owns just the queue and ephemeral Nostr relays. Both users still run the
// bundled transport, actual WebRTC channels, Workers, input and game physics.
const joins = [],
    waiting = new Map(),
    subscriptions = new Map();
const send = (ws, frame) => ws.send(JSON.stringify(frame));
function signal(ws) {
    const url = ws.url();
    if (new URL(url).pathname !== '/matchmaking') {
        ws.onClose(() => subscriptions.delete(ws));
        ws.onMessage((payload) => {
            const [type, id, filter] = JSON.parse(payload);
            if (type === 'REQ') {
                subscriptions.set(ws, { id, tag: filter['#d'][0] });
                send(ws, ['EOSE', id]);
            } else if (type === 'EVENT') {
                const event = id;
                send(ws, ['OK', event.id, true, '']);
                for (const [other, sub] of subscriptions)
                    if (
                        other !== ws &&
                        other.url() === url &&
                        event.tags.some(([key, value]) => key === 'd' && value === sub.tag)
                    )
                        send(other, ['EVENT', sub.id, event]);
            } else if (type === 'CLOSE') subscriptions.delete(ws);
        });
        return;
    }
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

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [
        '--disable-webgl',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
    ],
});
try {
    const errors = [];
    const pages = await Promise.all(
        [false, true].map(async (mobile) => {
            const page = await browser.newPage({
                viewport: mobile ? { width: 844, height: 390 } : { width: 960, height: 600 },
                isMobile: mobile,
                hasTouch: mobile,
                serviceWorkers: 'block',
            });
            page.on('pageerror', (e) => errors.push(e.message));
            page.setDefaultTimeout(15000);
            await page.routeWebSocket(/.*/, signal);
            await page.addInitScript(() => {
                const Peer = window.RTCPeerConnection;
                window.RTCPeerConnection = class extends Peer {
                    constructor(config) {
                        super({ ...config, iceServers: [] });
                    }
                };
            });
            if (!process.env.SITE)
                await page.route('http://127.0.0.1/**', async (route) => {
                    const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
                    if (file !== 'index.html' && !/^gamekit-app\/[\w.-]+\.js$/.test(file)) return route.abort();
                    await route.fulfill({
                        body: await readFile('site/' + file),
                        contentType: file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
                    });
                });
            await page.goto(process.env.SITE || 'http://127.0.0.1/');
            await page.waitForSelector('#online-start:enabled');
            return page;
        }),
    );
    const [pc, touch] = pages;
    const press = (p, selector) => p.locator(selector)[p === touch ? 'tap' : 'click']();
    const both = (fn) => Promise.all(pages.map(fn));
    const choose = async (p, mode) => {
        await press(p, '#online-start');
        await p.waitForSelector('#online-select[open]');
        await press(p, '#online-' + mode);
    };
    const queued = async (p, label) => {
        await p.waitForSelector('#online-cancel');
        await p.waitForFunction(
            (mode) => document.querySelector('#online-status').textContent.includes(mode + ' · 상대를 기다리'),
            label,
        );
    };
    const state = (p, value) => p.waitForSelector('#rematch-status[data-state="' + value + '"]');
    const start = async (ring) => {
        await both((p) =>
            p.waitForSelector(
                'body[data-seat] #arena[data-match-phase="fighting"][data-player-health="200"][data-opponent-health="200"]',
            ),
        );
        assert.deepEqual((await both((p) => p.locator('body').getAttribute('data-seat'))).sort(), ['blue', 'red']);
        for (const p of pages) assert.equal(await p.locator('body[data-ring]').count(), Number(ring));
    };
    const drop = async () => {
        await pc.keyboard.down('a');
        try {
            await both((p) => p.waitForSelector('#match-result[open]'));
        } finally {
            await pc.keyboard.up('a');
        }
        await both((p) => state(p, 'available'));
        for (const p of pages) {
            const f = await p.locator('#arena').evaluate((c) => ({ ...c.dataset }));
            assert.equal(f.matchReason, 'ring');
            assert.equal(f.winner, p === pc ? 'opponent' : 'player');
            assert.equal(f.ringLoss, p === pc ? 'player' : 'opponent');
            assert.equal(await p.locator('#restart-match').innerText(), '한 판 더');
        }
    };
    await choose(pc, 'ring');
    await queued(pc, '장외전');
    await choose(touch, 'sparring');
    await queued(touch, '기본 겨루기');
    assert.deepEqual(joins, ['ring', 'sparring']);
    assert.equal(waiting.size, 2);
    await press(touch, '#online-cancel');
    await choose(touch, 'ring');
    await start(true);
    assert.deepEqual(joins, ['ring', 'sparring', 'ring']);
    await drop();
    await press(pc, '#restart-match');
    await Promise.all([state(pc, 'waiting'), state(touch, 'offered')]);
    assert.equal(await pc.locator('#restart-match').innerText(), '신청 취소');
    assert.equal(await touch.locator('#restart-match').innerText(), '재대전 수락');
    await press(pc, '#restart-match');
    await both((p) => state(p, 'available'));
    await press(touch, '#restart-match');
    await Promise.all([state(touch, 'waiting'), state(pc, 'offered')]);
    await press(pc, '#restart-match');
    await start(true);
    await drop();
    assert.equal(joins.length, 3, 'the second round must reuse the same peer');
    await press(pc, '#result-home');
    await state(touch, 'left');
    assert.ok(await touch.locator('#restart-match').isDisabled());
    assert.equal(await touch.locator('#restart-match').innerText(), '재대전 불가');
    await press(touch, '#online-other');
    await queued(touch, '장외전');
    assert.equal(joins.at(-1), 'ring');
    await press(touch, '#online-cancel');
    await both((p) => choose(p, 'sparring'));
    await start(false);
    assert.deepEqual(joins, ['ring', 'sparring', 'ring', 'ring', 'sparring', 'sparring']);
    await pc.keyboard.down('a');
    try {
        await pc.waitForFunction(() => +document.querySelector('#arena').dataset.x < -2.9);
    } finally {
        await pc.keyboard.up('a');
    }
    await both((p) => p.waitForSelector('#arena[data-match-phase="fighting"]:not([data-ring-loss])'));
    assert.deepEqual(errors, []);
    console.log(
        'Isolated online queues, cliff falls, cancellation, mutual rematch, peer departure and sparring passed.',
    );
} finally {
    await browser.close();
}
