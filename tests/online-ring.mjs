import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { bindSimulationPacketTransport } from '../sdk/simulation-host.js';
import { DuelPerspective } from '../src/dojang/duel-perspective.js';
import { PhysicalDuelSession } from '../src/dojang/duel-rollback.js';
import { OnlineAuthority } from '../src/dojang/online-authority.js';
import { Dojang } from '../src/dojang/simulation.js';

await READY;
function network(delay) {
    const queue = [],
        receivers = [];
    let now = 0;
    return {
        clock: () => now,
        poll(hold = false) {
            now += 10;
            if (hold) return;
            while (queue.length && queue[0].at <= now) {
                const { i, bytes } = queue.shift();
                receivers[i](bytes);
            }
        },
        lane(i) {
            return {
                subscribe(fn) {
                    receivers[i] = fn;
                    return () => {};
                },
                send(bytes) {
                    queue.push({ i: 1 - i, at: now + delay, bytes: bytes.slice() });
                    return true;
                },
            };
        },
    };
}

// Both peers simulate the same world. Only the guest aims in the rotated view.
function kick(delay) {
    const net = network(delay);
    const pair = ['a', 'b'].map(
        (seat, i) =>
            new PhysicalDuelSession({
                seat,
                id: 'ring-match',
                mode: 'ring',
                transport: net.lane(i),
                clock: net.clock,
            }),
    );
    const [a, b] = pair;
    try {
        let t = 0;
        let verifiedThrough = 0;
        let contacts = 0;
        for (let step = 0; step < 1500; step++) {
            net.poll();
            for (const p of pair) {
                p.poll();
                assert.equal(p.session.failure, null);
            }
            if (!pair.every((p) => p.session.ready) || step % 5) continue;
            const through = Math.min(a.session.confirmedBoundary, b.session.confirmedBoundary);
            while (verifiedThrough < through) {
                const tick = ++verifiedThrough;
                const row = a.adapter.confirmedView(tick);
                if (!row?.contactPose) continue;
                const guest = DuelPerspective.confirmed(b.adapter.confirmedView(tick), true);
                const foot = guest.last.side === 1 ? 5 : 8;
                const p = row.contactPose.opponent.parts[foot][0];
                assert.deepEqual(guest.contactPose.parts[foot][0], { x: -p.x, y: p.y, z: -p.z });
                assert.equal(guest.contactPose.clock, row.contactPose.clock);
                contacts++;
            }
            if (pair.every((p) => p.resultConfirmed)) {
                if (pair.every((p) => p.session.confirmedBoundary === t)) break;
                continue;
            }
            const f = DuelPerspective.view(b.adapter.frame, true);
            const dx = f.opponent.root[0] - f.root[0],
                dz = f.opponent.root[2] - f.root[2],
                d = Math.hypot(dx, dz),
                x = dx / d,
                z = dz / d;
            const point = f.opponent.parts[1][0];
            const ready =
                !f.phase &&
                !f.recovery &&
                !f.opponent.recovery &&
                !f.match.ring.opponentFalling &&
                f.match.phase === 'fighting';
            const move = !ready ? 0 : d > 1.1 ? 0.65 : d < 0.9 ? -0.5 : 0;
            const attack = ready && d >= 0.8 && d <= 1.15;
            b.input(
                DuelPerspective.command(
                    {
                        x: move * x,
                        z: move * z,
                        attack: attack
                            ? { kind: 'heavy', age: 0, target: { x: point.x, y: point.y + 0.04, z: point.z } }
                            : null,
                    },
                    true,
                ),
                net.clock(),
            );
            for (const p of pair) assert.equal(p.advance(net.clock()).status, 'advanced');
            t++;
        }
        assert.ok(pair.every((p) => p.resultConfirmed));
        assert.equal(contacts, b.adapter.frame.opponent.hits, 'each confirmed red strike has one contact pose');
        assert.ok(a.session.metrics.rollbacks > 0);
        assert.equal(a.session.getStateHash(), b.session.getStateHash());
        assert.deepEqual(a.adapter.frame, b.adapter.frame);
        const clip = a.adapter.takeReplay(a.adapter.frame.match);
        assert.ok(clip, 'confirmed finish has a replay');
        assert.equal(clip.attacker, a.adapter.frame.match.winner);
        assert.deepEqual(clip, b.adapter.takeReplay(b.adapter.frame.match), 'corrected poses and contact must agree');
        const blue = a.adapter.frame,
            red = DuelPerspective.view(b.adapter.frame, true);
        const confirmed = DuelPerspective.confirmed(b.adapter.confirmedView(b.session.confirmedBoundary), true);
        assert.deepEqual(confirmed.match, red.match);
        assert.ok(red.hits > 0 && blue.match.playerHealth > 0 && blue.match.playerHealth < 200);
        assert.equal(blue.match.winner, 'opponent');
        assert.equal(red.match.winner, 'player');
        assert.equal(red.match.reason, 'ring');
        assert.equal(red.match.ring.loss, 'opponent');
        assert.equal(red.match.ring.opponentFalling, true);
        assert.equal(red.match.ring.playerFalling, false);
        const { x, z } = blue.match.ring.point;
        assert.deepEqual(red.match.ring.point, { x: -x, z: -z });
        console.log('Online kick', { delay, hits: red.hits, rollbacks: a.session.metrics.rollbacks });
    } finally {
        pair.forEach((p) => p.close());
    }
}
kick(80);

// No AI may take over an idle remote fighter. Restore both a falling and a
// terminal checkpoint, including the platform collider and the recorded drop.
const game = new Dojang({ mode: 'online', onlineMode: 'ring' });
try {
    const step = (x = 0) => game.advance({ dt: 0.05, x: 0, z: 0, remote: { x, z: 0 } });
    let f;
    for (let i = 0; i < 65; i++) f = step();
    assert.equal(f.opponent.last, null);
    assert.equal(f.match.playerHealth, 200);
    for (let i = 0; i < 50 && !f.match.ring.opponentFalling; i++) f = step(1);
    assert.ok(f.match.ring.opponentFalling && !f.match.ring.loss);
    const air = game.checkpoint();
    const finish = () => {
        for (let i = 0; i < 55; i++) step();
        return game.snapshot().match;
    };
    const result = finish();
    assert.equal(result.winner, 'player');
    const ended = game.checkpoint();
    game.restore(air);
    assert.deepEqual(finish(), result);
    game.restore(ended);
    assert.deepEqual(game.snapshot().match, result);
} finally {
    game.free();
}

// Keep the display lane occupied. Confirmed warnings and the outcome must
// reach both browsers over the reliable event lane even when no pose publishes.
function walkOff() {
    const net = network(60),
        peers = [],
        bridges = [],
        critical = [[], []],
        errors = [];
    const begin = performance.now();
    try {
        for (const [i, seat] of ['a', 'b'].entries()) {
            const connectionId = 'walk-' + seat;
            peers[i] = new OnlineAuthority({
                seat,
                connectionId,
                id: 'walk',
                mode: 'ring',
                publish: () => false,
                event(e) {
                    if (e.type === 'duel-confirmed') critical[i].push(DuelPerspective.confirmed(e.stable, i === 1));
                    else if (e.type === 'duel-error') errors.push(e.error);
                    else bridges[i]?.receive(e);
                },
            });
            bridges[i] = bindSimulationPacketTransport({
                id: connectionId,
                transport: net.lane(i),
                post: (m) => peers[i].receive(m),
            });
        }
        peers[1].input(DuelPerspective.command({ x: -1, z: 0 }, true));
        for (let i = 0; i < 700; i++) {
            // Delayed packets can confirm the entire warning zone in one poll.
            net.poll(i >= 65 && i < 110);
            peers.forEach((p) => p.tick(begin + net.clock()));
            assert.deepEqual(errors, []);
            if (critical.every((rows) => rows.at(-1)?.match.phase === 'result')) break;
        }
        const [blue, red] = critical;
        assert.ok(blue.some((f) => f.match.ring.opponentOutside && !f.match.ring.opponentFalling));
        assert.ok(red.some((f) => f.match.ring.playerFalling && !f.match.ring.loss));
        assert.equal(blue.at(-1).match.winner, 'player');
        assert.equal(red.at(-1).match.winner, 'opponent');
        assert.equal(red.at(-1).match.ring.loss, 'player');
        assert.equal(blue.at(-1).match.ring.loss, 'opponent');
        assert.equal(red.at(-1).match.playerHealth, 200);
        for (const rows of critical) {
            assert.equal(rows.at(-1).match.reason, 'ring');
            assert.ok(
                rows.every(({ match }) => !match.replay),
                'walking off must not trigger a kick replay',
            );
        }
    } finally {
        peers.forEach((p) => p.close());
        bridges.forEach((b) => b.close());
    }
}
walkOff();
