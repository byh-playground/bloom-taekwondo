import assert from 'node:assert/strict';
import { Vector3 as V } from 'three';
import { SwordLab, READY, HZ } from '../src/sword/simulation/world.js';
import { WoodenRing } from '../src/sword/simulation/wooden-ring.js';
import { SwordSession } from '../src/sword/session/rollback.js';
import { createInviteLink, readInviteLink } from '../sdk/transport.js';

await READY;
const zero = new V();
function scenario(shift, action) {
    const duel = new SwordLab({ ring: true, dual: true, separation: 1.34 });
    // Test-only placement of both complete rigs nearer the lip. All subsequent
    // motion, strikes, collision, balance recovery and fall use normal inputs.
    for (const body of [...duel.actors.flatMap((a) => a.bodies), ...duel.blades.map((b) => b.body)]) {
        const p = body.translation();
        body.setTranslation({ x: p.x, y: p.y, z: p.z - shift }, true);
    }
    for (let i = 0; i < HZ; i++) duel.step(zero, zero);
    const foe = duel.actors[1],
        start = foe.root.length();
    duel.input('hover', { x: action === 'guard' ? 0 : 1.1, y: 0.3, rayX: 0.61, rayY: 0.5 });
    if (action !== 'none') duel.input('heavy');
    let lossAt = null;
    let peak = start;
    for (let i = 0; i < 4 * HZ && !duel.ended; i++) {
        duel.step(zero, zero);
        peak = Math.max(peak, foe.root.length());
        // Crossing the painted edge is not in itself defeat.
        if (foe.hipHeight() >= 0 && lossAt === null) assert.equal(duel.ring.loss, null);
        if (duel.ring.loss && lossAt === null) {
            lossAt = duel.elapsed;
            assert.ok(foe.root.length() > duel.ring.radius && foe.hipHeight() < 0);
            assert.ok(!duel.ended);
        }
    }
    const snapshot = duel.snapshot();
    const result = {
        start,
        peak,
        hip: foe.hipHeight(),
        loss: snapshot.ring.loss,
        score: snapshot.score,
        transfer: snapshot.result?.transfer,
        speed: snapshot.result?.metrics?.speed,
    };
    assert.ok(duel.actors.every((a) => a.bodies.every((b) => b.isEnabled())));
    assert.ok(!duel.cut && duel.wounds.every((w) => !w));
    if (lossAt !== null) {
        assert.ok(duel.elapsed - lossAt >= 1.49 * HZ);
        assert.ok(foe.hipHeight() < -1);
        assert.equal(duel.snapshot(1).ring.loss, 'player');
    }
    duel.world.free();
    return result;
}
const edge = scenario(1.65, 'heavy'),
    center = scenario(0, 'heavy'),
    idle = scenario(1.65, 'none'),
    guard = scenario(1.65, 'guard');
console.log({ edge, center, idle, guard });
assert.equal(edge.loss, 'opponent');
assert.ok(edge.transfer > 100 && edge.peak - edge.start > 1.5);
assert.equal(center.loss, null);
assert.deepEqual(center.score, [1, 0]);
assert.equal(idle.loss, null);
assert.equal(guard.loss, null);
assert.deepEqual(idle.score, [0, 0]);
assert.deepEqual(guard.score, [0, 0]);

// Default ring start, normal movement and two actual commands, no placement or
// impulses injected. A clean first blow should push the opponent by ~1.5m,
// not itself decide the match; a follow-up from the new position can ring out.
{
    const duel = new SwordLab({ ring: true, dual: true });
    assert.equal(duel.ring.radius, 2.05);
    assert.equal(duel.actors[0].root.distanceTo(duel.actors[1].root), 2.7);
    const forward = new V(0, 0, -1);
    const details = [];
    for (let attempt = 0; attempt < 2; attempt++) {
        for (let n = 0; n < HZ * 3 && duel.actors[0].root.distanceTo(duel.actors[1].root) > 1.36; n++)
            duel.step(forward, attempt === 0 ? forward : zero);
        for (let n = 0; n < 20; n++) duel.step(zero, zero);
        const foe = duel.actors[1];
        const before = foe.root.clone();
        duel.input('hover', { x: 0, y: -1.1, rayX: 0.61, rayY: 0.5 });
        duel.input('heavy');
        let peak = 0;
        for (let n = 0; n < 4 * HZ && !duel.ended; n++) {
            duel.step(zero, zero);
            peak = Math.max(peak, foe.root.distanceTo(before));
        }
        details.push({
            attempt,
            peak,
            radial: foe.root.length(),
            impulse: duel.result?.transfer,
            loss: duel.ring.loss,
        });
        assert.equal(duel.score[0], attempt + 1);
        assert.ok(duel.result.transfer > 190);
        if (!attempt) {
            assert.ok(peak > 1.2 && peak < 2);
            assert.equal(duel.ring.loss, null);
            assert.ok(foe.root.length() > duel.ring.radius - 0.5);
        }
    }
    assert.equal(duel.ring.loss, 'opponent');
    assert.ok(duel.ended);
    console.log('default physical ring exchange', details);
    duel.world.free();
}

// The very same ring state evaluates actual body height and contact strength.
const rules = new WoodenRing();
const near = { root: new V(2.7, 0, 0), hipHeight: () => 0.25 };
const inside = { root: new V(0.1, 0, 0), hipHeight: () => -0.1 };
rules.settle([inside, near], 1);
assert.equal(rules.loss, null);
rules.settle([inside, { ...near, hipHeight: () => -0.01 }], 1.1);
assert.equal(rules.loss, 'opponent');
assert.ok(!rules.finished(1.1) && rules.finished(2.61));
const vectors = [];
const blade = {
    foe: {
        receiveRingImpact(hit, speed) {
            vectors.push(speed * 42);
            return speed * 42;
        },
    },
};
const hit = { part: 0, depth: 0.08, radius: 0.1, runup: 1, incidence: 1, drive: new V(1, 0, 0) };
assert.equal(rules.strike(blade, { ...hit, speed: 1 }, 'heavy'), false);
assert.equal(rules.strike(blade, { ...hit, speed: 18, depth: 0.001 }, 'heavy'), false);
const weak = rules.strike(blade, { ...hit, speed: 3 }, 'heavy');
const strong = rules.strike(blade, { ...hit, speed: 15 }, 'heavy');
assert.ok(strong > weak * 5);
assert.deepEqual(vectors, [weak, strong]);

// Actual GameKit rollback authority; two seats walk to the edge with real
// command packets. The loss must agree after prediction and rollback.
let reference;
for (const rtt of [0, 50, 100, 200]) {
    let now = 0,
        tick = 0;
    const packets = [],
        listeners = [];
    const peers = [0, 1].map(
        (i) =>
            new SwordSession({
                seat: i ? 'b' : 'a',
                id: 'sword-ring-test',
                ring: true,
                clock: () => now,
                onEvent: (e) => assert.notEqual(e.type, 'desync'),
                transport: {
                    subscribe(fn) {
                        listeners[i] = fn;
                        return () => {};
                    },
                    send(bytes) {
                        packets.push({ at: now + rtt / 2, target: 1 - i, bytes: bytes.slice() });
                        return true;
                    },
                },
            }),
    );
    for (let n = 0; n < 1800; n++, now += 5) {
        while (packets.length && packets[0].at <= now) {
            const p = packets.shift();
            listeners[p.target](p.bytes);
        }
        for (const peer of peers) {
            peer.session.poll();
            assert.equal(peer.session.failure, null);
        }
        if (peers.every((p) => p.resultConfirmed)) break;
        if (n % 10 || !peers.every((p) => p.session.ready)) continue;
        if (tick === 0) peers[0].input('move', { x: 0, z: 1 });
        for (const peer of peers) assert.equal(peer.advance().status, 'advanced');
        tick++;
    }
    const [a, b] = peers;
    const final = peers.map((p) => p.adapter.rows.get(p.adapter.end)?.frame);
    const hash = peers.map((p) => p.session.getStateHash());
    console.log(
        'ring rollback',
        rtt,
        tick,
        final.map((f) => f?.ring.loss),
        peers.map((p) => p.session.metrics.rollbacks),
        hash,
    );
    assert.ok(peers.every((p) => p.resultConfirmed));
    assert.equal(final[0].ring.loss, 'player');
    assert.equal(final[1].ring.loss, 'opponent');
    assert.equal(a.adapter.end, b.adapter.end);
    assert.equal(hash[0], hash[1]);
    assert.deepEqual(final[0].players, final[1].players.slice().reverse());
    // Final confirmed rows, not later predicted idle boundaries.
    reference ??= a.adapter.end;
    assert.equal(reference, a.adapter.end);
    peers.forEach((p) => p.close());
}
// Check actual blade contact as well as a fall-only match.
let contactHash;
for (const rtt of [0, 50, 100, 200]) {
    let now = 0,
        tick = 0,
        last = 0;
    const packets = [],
        listeners = [],
        log = [];
    const peers = [0, 1].map(
        (i) =>
            new SwordSession({
                seat: i ? 'b' : 'a',
                id: 'ring-contact',
                ring: true,
                clock: () => now,
                onEvent: (e) => assert.notEqual(e.type, 'desync'),
                transport: {
                    subscribe(fn) {
                        listeners[i] = fn;
                        return () => {};
                    },
                    send(bytes) {
                        packets.push({ at: now + rtt / 2, target: 1 - i, bytes: bytes.slice() });
                        return true;
                    },
                },
            }),
    );
    for (let n = 0; n < 4000; n++, now += 5) {
        while (packets.length && packets[0].at <= now) {
            const p = packets.shift();
            listeners[p.target](p.bytes);
        }
        for (const p of peers) {
            p.session.poll();
            assert.equal(p.session.failure, null);
        }
        const boundary = Math.min(...peers.map((p) => p.session.confirmedBoundary));
        while (last < boundary) {
            last++;
            const [a, b] = peers.map((p) => p.adapter.rows.get(last)?.frame);
            assert.deepEqual(a.score, b.score.slice().reverse());
            if (a.result?.transfer && !log.some((x) => x.id === a.result.id))
                log.push({ id: a.result.id, boundary: last, impulse: a.result.transfer, score: a.score });
        }
        if (n % 10 || !peers.every((p) => p.session.ready)) continue;
        if (tick >= 180) {
            if (peers.every((p) => p.session.confirmedBoundary === 180)) break;
            continue;
        }
        if (tick === 0) for (const p of peers) p.input('move', { x: 0, z: -1 });
        if (tick === 11) for (const p of peers) p.input('move', { x: 0, z: 0 });
        if (tick === 80) peers[0].input('move', { x: 0, z: -1 });
        if (tick === 94) peers[0].input('move', { x: 0, z: 0 });
        if (tick === 15 || tick === 98) {
            peers[0].input('blade', { kind: 'hover', point: { x: 0, y: -1.1, rayX: 0.61, rayY: 0.5 } });
            peers[0].input('blade', { kind: 'heavy' });
        }
        for (const p of peers) assert.equal(p.advance().status, 'advanced');
        tick++;
    }
    const [a, b] = peers;
    console.log(
        rtt,
        tick,
        last,
        log,
        a.adapter.frame.score,
        a.adapter.frame.ring.loss,
        a.session.getStateHash(),
        b.session.getStateHash(),
        a.session.metrics.rollbacks,
        b.session.metrics.rollbacks,
    );
    assert.equal(last, 180);
    assert.equal(a.session.getStateHash(), b.session.getStateHash());
    contactHash ??= a.session.getStateHash();
    assert.equal(contactHash, a.session.getStateHash());
    assert.deepEqual(log, [
        { id: 1, boundary: 25, impulse: 201.096, score: [1, 0] },
        { id: 2, boundary: 108, impulse: 201.096, score: [2, 0] },
    ]);
    assert.ok(a.resultConfirmed && b.resultConfirmed);
    assert.equal(a.adapter.end, 148);
    assert.equal(a.adapter.end, b.adapter.end);
    assert.equal(a.adapter.frame.ring.loss, 'opponent');
    assert.equal(b.adapter.frame.ring.loss, 'player');
    peers.forEach((p) => p.close());
}

const config = { gameCode: 'taekwondo', version: '0.13.4', url: 'https://example.test/sword/' };
for (const mode of ['sword', 'sword-ring']) {
    const link = createInviteLink({ ...config, mode });
    assert.equal(readInviteLink({ ...config, url: link.url }).mode, mode);
}
class ContactFixture extends SwordLab {
    clock = 0;
    constructor() {
        super({ ring: true, separation: 1.34 });
    }
    opponent() {
        const [player, enemy] = this.actors;
        const rival = this.blades[1];
        const tick = this.clock++;
        const move = new V();
        if (rival.stun || rival.attack || !enemy.upright()) return move;
        const gap = player.root.clone().sub(enemy.root);
        if (tick < HZ && (gap.length() > 1.4 || gap.length() < 1.18))
            move.copy(gap)
                .normalize()
                .multiplyScalar(gap.length() > 1.4 ? 0.64 : -0.42);
        if (tick === HZ) {
            rival.lane = -1;
            this.warning = 'test';
            rival.height = 0;
        }
        if (tick === Math.round(1.48 * HZ) && this.warning) rival.strike(player.bodies[1].translation());
        return move;
    }
}
for (const guard of [-1, 0, 1]) {
    const duel = new ContactFixture();
    for (let i = 0; i < 240; i++) {
        if (i === 40) duel.place(new V(-0.3, guard ? 1.15 : 2.1, guard * 0.83));
        duel.step();
    }
    if (guard === -1) {
        assert.ok(duel.result.impulse > 0);
        assert.deepEqual(duel.score, [0, 0]);
    } else {
        assert.ok(duel.result.transfer > 100);
        assert.deepEqual(duel.score, [0, 1]);
    }
    assert.equal(duel.ring.loss, null);
    duel.world.free();
}
