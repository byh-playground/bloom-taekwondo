import assert from 'node:assert/strict';
import { JudoInput, JudoSession } from '../src/judo/session/rollback.js';
import { JudoRound } from '../src/judo/simulation/round.js';
import { HZ, READY } from '../src/judo/simulation/world.js';
import { duelProfile } from '../src/shared/duel-profile.js';

await READY;
assert.equal(duelProfile.tickRate, 20);
assert.equal(HZ / duelProfile.tickRate, 6);
assert.equal(duelProfile.baseInputDelayTicks, 0);
const axes = { x: -1, z: 1, px: 0, pz: -1, dx: 1, dy: 0, dz: -1 };
for (let leg = 0; leg <= 4; leg++) {
    const sample = { ...axes, leg, turn: leg === 0 };
    assert.deepEqual(JudoInput.decode(JudoInput.encode(sample)), sample);
}
assert.equal(JudoInput.decode(JudoInput.encode({ x: NaN, turn: false })).x, 0);
assert.equal(JudoInput.decode(new Uint8Array(JudoInput.size).fill(255)).leg, 0);

function controls(i, t) {
    const toward = i ? -1 : 1;
    if (t < 13) return { x: toward };
    if (t < 26) return i ? { px: toward * 0.8, pz: 0.5 } : { leg: 2, x: t < 19 ? 0 : 1 };
    if (t < 32) return {};
    if (t < 49) return i ? { leg: 3, dz: 0.3, dy: t >= 43 ? 0.56 : 0 } : { z: -0.4 };
    if (t < 58) return { x: toward * 0.8 };
    if (t < 75) return i ? { turn: true, px: t > 67 ? 1 : 0 } : { z: 0.4 };
    return { x: toward, z: i ? -0.25 : 0.25 };
}

// Real GameKit packets, two independent Rapier worlds. Jitter deliberately
// reorders inputs and rolls a single peer through grip creation and release.
function play(jitter) {
    let now = 0,
        tick = 0,
        checked = 0,
        seed = 12345;
    const packets = [],
        listeners = [],
        hashes = [],
        events = [];
    const readClock = () => now;
    const peers = [0, 1].map(
        (i) =>
            new JudoSession({
                seat: i ? 'b' : 'a',
                id: 'judo-delayed',
                clock: readClock,
                onEvent: (event) => {
                    if (['desync', 'history-exhausted', 'protocol-error', 'failed'].includes(event.type))
                        events.push(event.type);
                },
                transport: {
                    subscribe(fn) {
                        listeners[i] = fn;
                        return () => {};
                    },
                    send(bytes) {
                        seed = (seed * 16807) % 2147483647;
                        packets.push({
                            bytes: bytes.slice(),
                            target: 1 - i,
                            at: now + (jitter ? (i ? 10 : 25) + (seed % 100) : 0),
                        });
                        return true;
                    },
                },
            }),
    );
    const direct = new JudoRound('online');
    try {
        let grips = false;
        for (let pulse = 0; pulse < 2100; pulse++, now += 5) {
            for (const p of packets.filter((p) => p.at <= now)) {
                packets.splice(packets.indexOf(p), 1);
                listeners[p.target](p.bytes);
            }
            for (const peer of peers) {
                peer.session.poll();
                assert.equal(peer.session.failure, null);
            }
            assert.deepEqual(events, []);
            const confirmed = Math.min(...peers.map((p) => p.session.confirmedBoundary));
            while (checked < confirmed) {
                checked++;
                const [a, b] = peers.map((p) => p.adapter.rows.get(checked));
                const [h1, h2] = peers.map((p) => p.session.getStateHash(checked));
                assert.equal(typeof h1, 'number');
                assert.equal(h1, h2, 'different confirmed states at ' + checked);
                hashes.push(h1);
                const inputs = [0, 1].map((i) => JudoInput.decode(JudoInput.encode(controls(i, checked - 1))));
                for (let j = 0; j < HZ / duelProfile.tickRate; j++) direct.step(inputs);
                assert.deepEqual(a, direct.frame(0), 'host disagrees with an unreplayed simulation at ' + checked);
                assert.deepEqual(b, direct.frame(1), 'guest disagrees with an unreplayed simulation at ' + checked);
                assert.equal(a.player.root.x, -b.opponent.root.x);
                assert.equal(a.player.root.z, -b.opponent.root.z);
                assert.deepEqual(a.score, b.score.slice().reverse());
                if (!a.ended) assert.equal(a.tick, checked * 3);
                assert.equal(a.player.falls, b.opponent.falls);
                assert.equal(a.ippons, b.opponentIppons);
                assert.equal(a.ended, b.ended);
                grips ||= a.gripped;
            }
            if (checked === 96) break;
            if (tick === 96 || now % (1000 / duelProfile.tickRate) || !peers.every((p) => p.session.ready)) continue;
            for (const [i, p] of peers.entries()) {
                p.input(controls(i, tick));
                assert.equal(p.advance().status, 'advanced');
            }
            tick++;
        }
        assert.equal(checked, 96);
        assert.ok(grips, 'exercise physical gi grips');
        const rollbacks = peers.map((p) => p.session.metrics.rollbacks);
        if (jitter) assert.ok(rollbacks.every((n) => n > 0));
        for (const p of peers) assert.ok(p.adapter.rows.size <= duelProfile.stateHistorySize + 2);
        console.log('Judo 20 TPS', { jitter, checked, rollbacks, hash: hashes.at(-1) });
        return hashes;
    } finally {
        direct.close();
        for (const p of peers) p.close();
    }
}
assert.deepEqual(play(true), play(false), 'delayed peer input changed a confirmed outcome');
