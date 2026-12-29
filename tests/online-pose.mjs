import assert from 'node:assert/strict';
import { DuelPerspective } from '../src/dojang/duel-perspective.js';
import { PeerPoseView } from '../src/dojang/online-pose.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);
const body = (x, z, clock, sign = 1, hits = 0) => ({
    root: [x, 1, z],
    bag: { x: x + 1, y: 1, z: z + 1 },
    parts: Array.from({ length: 15 }, (_, i) => [
        { x: x + i * 0.01, y: 1 + i * 0.01, z },
        { x: 0, y: 0, z: 0, w: sign },
    ]),
    hits,
    clock,
    last: hits ? { id: 1, hit: true, impact: { x: 2, y: 1.5, z: -3 } } : null,
    poise: { value: 1 },
});
const frame = (x, clock, sign = 1, hits = 0) => ({
    ...body(x - 0.7, 0.2, clock, sign, hits),
    opponent: body(x + 0.7, -0.2, clock, sign),
    match: { playerHealth: 93, opponentHealth: 84, winner: 'opponent', phase: 'fighting' },
    net: { tick: Math.round(clock * 20), confirmed: Math.round(clock * 20), rollbacks: 0 },
});

// Canonical state never changes; both seats see own torso on the left.
// Screen-right/down are transformed once, to the correct canonical command.
const canonical = frame(0, 1, 1, 1);
canonical.last.incoming = { x: 0.8, y: 0.4, z: -0.2 };
const before = structuredClone(canonical);
const away = DuelPerspective.view(canonical, true);
assert.equal(away.redSeat, true);
assert.equal(away.root[0], canonical.root[0]);
assert.equal(away.opponent.root[0], canonical.opponent.root[0]);
assert.equal(away.match.playerHealth, 84);
assert.equal(away.match.opponentHealth, 93);
assert.equal(away.match.winner, 'player');
assert.deepEqual(away.opponent.last.impact, { x: -2, y: 1.5, z: 3 });
assert.deepEqual(away.opponent.last.incoming, { x: -0.8, y: 0.4, z: 0.2 });
assert.deepEqual(DuelPerspective.confirmed(canonical, true).opponent.last.incoming, away.opponent.last.incoming);
assert.deepEqual(away.parts[0][1], { x: 0, y: 1, z: -0, w: -0 });
assert.deepEqual(canonical, before);
const input = {
    x: 0.75,
    z: 0.3,
    jump: true,
    jumpAge: 0.015,
    clearAttack: false,
    attack: { kind: 'heavy', target: { x: -0.3, y: 1, z: 0.8 }, age: 0.045 },
    sentAtMs: 1234,
};
const rotated = DuelPerspective.command(input, true);
assert.deepEqual(rotated, {
    ...input,
    x: -0.75,
    z: -0.3,
    attack: { ...input.attack, target: { x: 0.3, y: 1, z: -0.8 } },
});
assert.deepEqual(DuelPerspective.command(rotated, true), input);
assert.strictEqual(DuelPerspective.view(canonical, false), canonical);
assert.strictEqual(DuelPerspective.command(input, false), input);

const view = new PeerPoseView();
const deltas = [];
let prev = null;
for (let i = 0; i < 180; i++) {
    const t = (i * 1000) / 60;
    if (i % 3 === 0) view.capture(frame((t * 2.75) / 1000, t / 1000, i % 2 ? -1 : 1), t);
    const f = view.sample(t);
    near(f.root[0], f.parts[0][0].x);
    near(f.bag.x, f.root[0] + 1);
    near(f.opponent.root[0], f.opponent.parts[0][0].x);
    near(Math.abs(f.parts[0][1].w), 1);
    if (i > 12 && prev !== null) deltas.push(f.root[0] - prev);
    prev = f.root[0];
}
assert.ok(deltas.length > 150);
assert.ok(deltas.every((d) => Math.abs(d - 2.75 / 60) < 1e-8));
console.log('20 TPS @ 60Hz source trace, root/joint/bag deltas:', deltas.length, Math.max(...deltas));

// Bursted receipts, late rollback correction, and terminal confirmation at the same
// physics timestamp must not rewind display time or separate the root and joints.
const delayed = new PeerPoseView();
delayed.capture(frame(0, 0), 0);
delayed.capture(frame(0.1, 0.05), 55);
assert.equal(delayed.sample(56).root[0], -0.7);
let clock = -1,
    last = 0;
for (const [arrival, time, x, rollbacks] of [
    [90, 0.1, 0.2, 0],
    [145, 0.15, 0.31, 1],
    [220, 0.2, 0.4, 1],
    [221, 0.25, 0.5, 1],
    [310, 0.3, 0.6, 2],
]) {
    const f = frame(x, time, 1, time >= 0.25 ? 1 : 0);
    f.net.rollbacks = rollbacks;
    delayed.capture(f, arrival);
    for (let t = arrival; t < arrival + 12; t += 3) {
        const p = delayed.sample(t);
        assert.ok(p.clock >= clock);
        clock = p.clock;
        near(p.root[0], p.parts[0][0].x);
        near(p.bag.x, p.root[0] + 1);
        assert.ok(p.hits >= last);
        last = p.hits;
    }
}
const frozen = frame(0.6, 0.3, 1, 2);
frozen.net.confirmed += 1;
frozen.match.phase = 'result';
delayed.capture(frozen, 330);
const end = delayed.sample(600);
near(end.clock, 0.3);
assert.equal(end.hits, 2);
assert.equal(end.match.phase, 'result');
assert.deepEqual(end.last.impact, { x: 2, y: 1.5, z: -3 });
const previous = structuredClone(end);
delayed.capture(frame(-999, 0.15), 601);
assert.deepEqual(delayed.sample(650), previous);
// Fresh match cannot inherit another seat's history or sign.
const fresh = new PeerPoseView();
assert.equal(fresh.presented, null);
fresh.capture(away, 1000);
assert.deepEqual(fresh.sample(1000).root, away.root);
console.log('Local perspective, inverse input, quaternion shortest path, coherent rollback and terminal pose passed.');
