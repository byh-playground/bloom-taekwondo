import assert from 'node:assert/strict';
import { launch, localRelay, peerPage, site } from './online-fixture.mjs';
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

const browser = await launch();
try {
    const errors = [];
    const pages = await Promise.all(
        [false, true].map(async (mobile) => {
            const page = await peerPage(browser, mobile, signal, errors);
            await page.goto(site);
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
    // Both HUDs must show the same tally from their own seat.
    const score = async (p, touchWins, resultDraws = null, pcWins = 0) => {
        const [own, other] = p === pc ? [pcWins, touchWins] : [touchWins, pcWins];
        for (const [side, wins] of [
            ['player', own],
            ['opponent', other],
        ]) {
            const badge = p.locator('#' + side + '-wins');
            // The cliff finish deliberately hides the fight HUD behind its result.
            if (resultDraws === null) assert.ok(await badge.isVisible());
            assert.equal(await badge.textContent(), wins + '승');
        }
        assert.equal(await p.locator('#series-result').isVisible(), resultDraws !== null);
        if (resultDraws === null) return;
        assert.equal(await p.locator('#series-player').innerText(), String(own));
        assert.equal(await p.locator('#series-opponent').innerText(), String(other));
        const draws = p.locator('#series-draws');
        assert.equal(await draws.isVisible(), resultDraws > 0);
        if (resultDraws) assert.equal(await draws.innerText(), resultDraws + '무');
    };
    const start = async (ring, touchWins, pcWins = 0) => {
        await both((p) =>
            p.waitForSelector(
                'body[data-seat] #arena[data-match-phase="fighting"][data-player-health="200"][data-opponent-health="200"]',
            ),
        );
        const ids = await both(async (p) => {
            await p.waitForFunction(() => Number(document.querySelector('#arena').dataset.netConfirmed) > 0);
            const identity = await p.evaluate(() => ({
                seat: document.body.dataset.seat,
                peer: window.connectedPeer(),
            }));
            assert.ok(identity.peer >= 0);
            await score(p, touchWins, null, pcWins);
            assert.equal(await p.locator('#replay').isVisible(), false);
            assert.equal(await p.locator('body[data-ring]').count(), Number(ring));
            assert.equal(await p.locator('#opponent-name').textContent(), ring ? '장외전 · 상대' : '상대');
            assert.equal(await p.locator('#arena').getAttribute('data-ring-loss'), ring ? '' : null);
            assert.ok(await p.locator('#ring-next').isHidden());
            for (const side of ['player', 'opponent'])
                assert.equal(await p.locator('#' + side + '-health').textContent(), '200');
            return identity;
        });
        assert.deepEqual(ids.map((id) => id.seat).sort(), ['blue', 'red']);
        return ids;
    };
    const drop = async (touchWins, draws) => {
        await pc.keyboard.down('a');
        try {
            await both((p) => p.waitForSelector('#match-result[open]'));
        } finally {
            await pc.keyboard.up('a');
        }
        await both((p) => state(p, 'available'));
        for (const p of pages) {
            const f = await p.locator('#arena').evaluate((c) => ({ ...c.dataset }));
            await score(p, touchWins, draws);
            assert.equal(f.matchReason, 'ring');
            assert.equal(f.winner, p === pc ? 'opponent' : 'player');
            assert.equal(f.ringLoss, p === pc ? 'player' : 'opponent');
            assert.equal(await p.locator('#restart-match').innerText(), '한 판 더');
        }
    };
    await both((p) =>
        p.evaluate(() => {
            const replay = document.querySelector('#replay');
            const result = document.querySelector('#match-result');
            window.dialogTrace = [];
            const observer = new MutationObserver((changes) => {
                for (const change of changes) {
                    if (change.attributeName === 'open' && change.oldValue === null)
                        window.dialogTrace.push(change.target.id);
                    if (change.attributeName === 'data-cut' && replay.dataset.cut === '1')
                        window.dialogTrace.push('second');
                }
                if (replay.open && result.open) window.dialogTrace.push('overlap');
            });
            const options = { attributeFilter: ['open', 'data-cut'], attributeOldValue: true };
            observer.observe(replay, options);
            observer.observe(result, options);
        }),
    );
    await choose(pc, 'ring');
    await queued(pc, '장외전');
    await choose(touch, 'sparring');
    await queued(touch, '기본 겨루기');
    assert.deepEqual(joins, ['ring', 'sparring']);
    assert.equal(waiting.size, 2);
    await press(touch, '#online-cancel');
    await choose(touch, 'ring');
    const firstPair = await start(true, 0);
    assert.deepEqual(joins, ['ring', 'sparring', 'ring']);
    await drop(1, 0);
    await press(pc, '#restart-match');
    await Promise.all([state(pc, 'waiting'), state(touch, 'offered')]);
    assert.equal(await pc.locator('#restart-match').innerText(), '신청 취소');
    assert.equal(await touch.locator('#restart-match').innerText(), '재대전 수락');
    await press(pc, '#restart-match');
    await both((p) => state(p, 'available'));
    await both((p) => score(p, 1, 0));
    await press(touch, '#restart-match');
    await Promise.all([state(touch, 'waiting'), state(pc, 'offered')]);
    await press(pc, '#restart-match');
    assert.deepEqual(await start(true, 1), firstPair);
    await drop(2, 0);
    assert.equal(joins.length, 3, 'the second round must reuse the same peer');
    await press(pc, '#result-home');
    await state(touch, 'left');
    await score(touch, 2, 0);
    assert.ok(await touch.locator('#restart-match').isDisabled());
    assert.equal(await touch.locator('#restart-match').innerText(), '재대전 불가');
    await press(touch, '#online-other');
    await queued(touch, '장외전');
    assert.equal(joins.at(-1), 'ring');
    await press(touch, '#online-cancel');
    // The fast path starts the new pair on the cliff. The full run also
    // waits out an actual 60-second draw and switches that same pair to ring.
    const quick = process.argv.includes('--quick');
    const draws = quick ? 0 : 1;
    const mode = quick ? 'ring' : 'sparring';
    await both((p) => choose(p, mode));
    const secondPair = await start(quick, 0);
    assert.deepEqual(joins, ['ring', 'sparring', 'ring', 'ring', mode, mode]);
    if (!quick) {
        await pc.keyboard.down('a');
        try {
            await pc.waitForFunction(() => +document.querySelector('#arena').dataset.x < -2.9);
        } finally {
            await pc.keyboard.up('a');
        }
        await both((p) => p.waitForSelector('#arena[data-match-phase="fighting"]:not([data-ring-loss])'));
        await both((p) => p.waitForSelector('#match-result[open]', { timeout: 90000 }));
        await both((p) => state(p, 'available'));
        for (const p of pages) {
            assert.equal(await p.locator('#arena').getAttribute('data-match-reason'), 'time');
            assert.equal(await p.locator('#arena').getAttribute('data-winner'), 'draw');
            await score(p, 0, 1);
        }
        const switchMode = async (sender, receiver, ring, touchWins) => {
            const label = ring ? '장외전' : '기본 겨루기';
            await press(sender, '#rematch-switch');
            await Promise.all([state(sender, 'waiting'), state(receiver, 'offered')]);
            assert.ok((await receiver.locator('#rematch-status').textContent()).includes(label));
            assert.equal(await receiver.locator('#rematch-switch').innerText(), label + ' 수락');
            await both((p) => score(p, touchWins, 1));
            await press(receiver, '#rematch-switch');
            assert.deepEqual(await start(ring, touchWins), secondPair, 'keep the same WebRTC peer and seat');
            assert.equal(joins.length, 6, 'switching modes should not rejoin the queue');
        };
        await switchMode(pc, touch, true, 0);
    }
    await drop(1, draws);
    await both(async (p) => {
        assert.deepEqual(await p.evaluate(() => window.dialogTrace), Array(3 + draws).fill('match-result'));
        await p.evaluate(() => (window.dialogTrace = []));
    });
    await press(pc, '#restart-match');
    await state(touch, 'offered');
    await press(touch, '#restart-match');
    assert.deepEqual(await start(true, 1), secondPair);
    // Handle the first cut on the browser's clock. A remote Playwright round
    // trip under load can take longer than the whole first cut.
    await pc.evaluate(() => {
        const replay = document.querySelector('#replay');
        const skip = new MutationObserver(() => {
            if (!replay.open) return;
            skip.disconnect();
            document.querySelector('#replay-skip').click();
        });
        skip.observe(replay, { attributeFilter: ['open'] });
    });
    // Close the gap after each heavy kick. Use the actual projected opponent and
    // the regular browser input path so both seats receive a confirmed finish.
    let moving = '';
    let lastKick = -1;
    try {
        for (;;) {
            const f = await pc.locator('#arena').evaluate((canvas) => ({ ...canvas.dataset }));
            if (f.matchPhase !== 'fighting') break;
            assert.ok(+f.simulationClock < 30, 'expected the kicks to knock the opponent off the cliff');
            const dx = f.opponentRootX - f.x;
            const dz = f.opponentRootZ - f.z;
            const ready = !+f.phase && !f.recovery && !f.opponentRecovery && f.simulationClock - lastKick > 0.55;
            const approach = ready && Math.hypot(dx, dz) > 1.25;
            const key = approach ? (Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'd' : 'a') : dz > 0 ? 's' : 'w') : '';
            if (moving !== key) {
                if (moving) await pc.keyboard.up(moving);
                if (key) await pc.keyboard.down(key);
                moving = key;
            }
            if (ready && !approach) {
                lastKick = +f.simulationClock;
                await pc.mouse.click(+f.opponentX, +f.opponentY, { button: 'right' });
            }
            await pc.waitForTimeout(45);
        }
    } finally {
        if (moving) await pc.keyboard.up(moving);
    }
    await pc.waitForSelector('#match-result[open]');
    await touch.waitForSelector('#replay[open]');
    await press(pc, '#rematch-switch');
    await Promise.all([state(pc, 'waiting'), state(touch, 'offered')]);
    for (const p of pages) {
        assert.equal(await p.locator('#arena').getAttribute('data-match-reason'), 'ring');
        assert.equal(await p.locator('#arena').getAttribute('data-winner'), p === pc ? 'player' : 'opponent');
        await score(p, 1, draws, 1);
        assert.deepEqual(
            await p.evaluate(() => window.dialogTrace),
            p === pc ? ['replay', 'match-result'] : ['replay', 'second', 'match-result'],
        );
    }
    assert.equal(await touch.locator('#rematch-switch').innerText(), '기본 겨루기 수락');
    await press(touch, '#rematch-switch');
    assert.deepEqual(await start(false, 1, 1), secondPair);
    assert.equal(joins.length, 6, 'switching modes should not rejoin the queue');
    await pc.keyboard.down('a');
    try {
        await pc.waitForFunction(() => +document.querySelector('#arena').dataset.x < -1);
    } finally {
        await pc.keyboard.up('a');
    }
    assert.deepEqual(errors, []);
    console.log(
        'Mirrored series scores, isolated online queues, cliff falls, cancellation, mutual rematch, peer departure and mode switching passed.',
    );
} finally {
    await browser.close();
}
