import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { beginStride, carryStride } from '../src/dojang/running-kick.js';

await READY;
const forward = new Vector3(1, 0, 0);
const sprint = forward.clone().multiplyScalar(2.7);
for (const [velocity, gait, aimRange] of [
    [new Vector3(), sprint, 1.7],
    [sprint, new Vector3(), 1.7],
    [sprint, sprint, 0.9],
    [sprint.clone().negate(), sprint.clone().negate(), 1.7],
    [new Vector3(0, 0, 2.7), new Vector3(0, 0, 2.7), 1.7],
]) {
    const a = { aimRange };
    beginStride(a, forward, velocity, gait);
    assert.equal(a.run, undefined);
}
const action = { aimRange: 1.7, phase: 0.1, clip: { contact: 0.6 } };
beginStride(action, forward, sprint, sprint);
const reverse = { x: -0.95, z: 0 };
carryStride(action, reverse);
assert.equal(reverse.x, -0.95);
const coast = { x: 0, z: 0 };
carryStride(action, coast);
assert.equal(coast.x, 0, 'braking must not re-engage the stride');

// Move away first, then approach the oscillating rack at a run. These are
// real movement inputs and collision results, with no changes to the pose.
function chase(kind, held, range) {
    const game = new Dojang({ mode: 'moving' });
    try {
        let frame = game.snapshot();
        const tick = (x, attack) => (frame = game.advance({ dt: 1 / HZ, x, z: 0, attack }));
        for (let i = 0; i < 76; i++) tick(-1);
        for (let i = 0; i < 180 && frame.boards.x - frame.root[0] > range; i++) tick(1);
        const start = frame.root[0],
            b = frame.boards;
        assert.ok(Math.abs(b.x - start - range) < 0.04);
        const target = { x: b.x, y: b.y, z: b.z };
        let lift = 0,
            early = 0,
            progress = 0,
            plant;
        for (let i = 0; i < HZ; i++) {
            tick(held, i === 0 ? { kind, target } : null);
            if (i === 0) assert.equal(frame.last?.id, 1);
            const support = frame.parts[frame.last.side === 1 ? 8 : 5][0];
            if (i < 20) lift = Math.max(lift, support.y);
            if (i === 14) early = frame.root[0] - start;
            if (i === 35) {
                progress = frame.root[0] - start;
                plant = support.y;
            }
            assert.ok(!frame.groundedFall);
        }
        return { lift, plant, early, progress, score: frame.boards.arcade.score };
    } finally {
        game.free();
    }
}
for (const kind of ['light', 'heavy'])
    for (const held of [0, 1]) {
        const run = chase(kind, held, 1.55);
        assert.ok(run.lift > 0.11 && run.plant < 0.1, JSON.stringify(run));
        assert.ok(run.early > 0.21 && run.progress > 0.68, JSON.stringify(run));
        assert.ok(run.score > 0);
    }
assert.equal(chase('light', 0, 2.1).score, 0, 'momentum does not guarantee contact');
console.log('Running kicks: planted stride, held and released input, braking and real range passed.');

// A late network input can restore the world between the last stride and
// contact. Replaying the same release must preserve both travel and damage.
const duel = new Dojang({ mode: 'online' });
try {
    let f = duel.snapshot();
    function step(x, attack) {
        f = duel.advance({ x, z: 0, dt: 1 / HZ, attack, remote: { x: 0, z: 0 } });
    }
    for (let i = 0; i < 68; i++) step(-1);
    for (let i = 0; i < 150 && f.opponent.root[0] - f.root[0] > 1.85; i++) step(1);
    step(1, { kind: 'light', target: f.opponent.parts[1][0] });
    for (let i = 0; i < 9; i++) step(1);
    assert.ok(f.phase > 0 && !f.last.hit);
    const checkpoint = duel.checkpoint();
    function release() {
        for (let i = 0; i < 70; i++) step(0);
        return { root: f.root, health: f.match.opponentHealth, hits: f.hits };
    }
    const result = release();
    assert.equal(result.hits, 1);
    duel.restore(checkpoint);
    assert.deepEqual(release(), result);
} finally {
    duel.free();
}
