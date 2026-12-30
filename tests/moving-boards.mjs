import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { RackTravel } from '../src/dojang/rack-travel.js';
import { MOVING_COUNT, MOVING_RISE, MOVING_SWAY, RACK } from '../src/dojang/board-spec.js';

await READY;
const dt = 1 / HZ;
const aim = (y = RACK.y, z = 0) => ({ kind: 'light', target: { x: RACK.x, y, z } });
const tick = (g, attack) => g.advance({ dt, x: 0, z: 0, attack });

// Exercise the actual kinematic pad through a change of axis and a miss.
const duel = new Dojang({ mode: 'moving' });
try {
    let f = duel.snapshot(),
        missTick = 0,
        freezeTicks = 0,
        lastXZ = 0,
        peak = 0;
    assert.equal(f.boards.count, MOVING_COUNT);
    assert.equal(f.boards.moving, true);
    assert.equal(f.boards.last, null);
    for (let i = 0; i < 400; i++) {
        const before = f.boards;
        f = tick(duel, i === 0 || i === 95 ? aim() : i === 190 ? aim(0.25, -1.5) : undefined);
        const b = f.boards;
        assert.equal(b.y, f.bag.y);
        assert.equal(b.z, f.bag.z);
        assert.ok(Math.hypot(b.y - before.y, b.z - before.z) < 0.04, 'no teleport on rearm or reset');
        if (!b.ready) {
            freezeTicks++;
            assert.deepEqual(b.last.center, { x: b.x, y: b.y, z: b.z });
            assert.ok(b.last.score >= 1 && b.last.score <= MOVING_COUNT);
            assert.equal(b.streak, b.attempt);
            assert.equal(b.last.streak, b.streak);
            assert.ok(b.last.record);
            for (const mark of b.last.marks) {
                assert.ok(Math.abs(mark.y - b.y) <= b.height / 2 + 1e-5);
                assert.ok(Math.abs(mark.z - b.z) <= b.width / 2 + 1e-5);
            }
        }
        if (b.misses !== before.misses) {
            assert.equal(b.misses, 1);
            assert.equal(f.last.id, 3);
            assert.equal(f.last.hit, false);
            assert.ok(f.phase > 0.65, 'wait until recovery before reporting miss');
            assert.equal(b.streak, 0);
            assert.equal(b.last.id, 2, 'a whiff cannot manufacture a contact');
            missTick = i;
        }
        if (i === 150) assert.equal(b.streak, 2);
        if (i === 190) lastXZ = Math.abs(b.z);
        peak = Math.max(peak, Math.abs(b.z));
    }
    assert.ok(freezeTicks > 12 && peak > 0.25 && lastXZ > 0);
    assert.ok(missTick > 190 && f.boards.misses === 1);
    assert.equal(f.boards.best, 2);
    assert.equal(f.boards.attempt, 2);
    assert.equal(f.boards.z, 0, 'return to introductory vertical motion on miss');
} finally {
    duel.free();
}

// A glancing contact is a scored attempt but breaks the run. The record has no
// relationship to the ten-sheet limit in stationary practice.
const edge = new Dojang({ mode: 'moving', best: 31 });
try {
    let f;
    for (let i = 0; i < 175; i++) {
        f = tick(edge, i === 0 ? aim() : i === 80 ? aim(1.67, 0.26) : undefined);
        if (i === 75) assert.equal(f.boards.streak, 1);
    }
    assert.equal(f.boards.last.score, 0);
    assert.equal(f.boards.attempt, 2);
    assert.equal(f.boards.streak, 0);
    assert.equal(f.boards.best, 31);
    assert.equal(f.boards.last.record, false);
    assert.equal(f.boards.misses, 0);
} finally {
    edge.free();
}

const rail = new RackTravel();
let prior = RACK;
for (const streak of [0, 1, 2, 4, 6, 8, 10, 12, 1200, 0]) {
    rail.resume();
    const extremes = { y: 0, z: 0 };
    for (let i = 0; i < 3 * HZ; i++) {
        const centre = rail.step(dt, streak);
        assert.ok(Math.hypot(centre.y - prior.y, centre.z - prior.z) < 0.04);
        assert.ok(Math.abs(centre.y - RACK.y) <= MOVING_RISE + 1e-6);
        assert.ok(Math.abs(centre.z - RACK.z) <= MOVING_SWAY + 1e-6);
        if (i > HZ) {
            extremes.y = Math.max(extremes.y, Math.abs(centre.y - RACK.y));
            extremes.z = Math.max(extremes.z, Math.abs(centre.z - RACK.z));
        }
        prior = { ...centre };
    }
    if (streak < 2) assert.ok(extremes.y > 0.3 && extremes.z === 0);
    if (streak === 2) assert.ok(extremes.y === 0 && extremes.z > 0.4);
    if (streak >= 4 && streak < 12) assert.ok(extremes.y > 0.25 && extremes.z > 0.3);
}

// Aim one kick ahead using a separate idle observation of the same rail.
// All three trials start at the same real position and use the same attack.
const reference = new Dojang({ mode: 'moving' });
const heights = [reference.snapshot().boards.y];
try {
    for (let i = 0; i < 3 * HZ; i++) heights.push(tick(reference).boards.y);
} finally {
    reference.free();
}
const scores = [0, 0, 0];
for (let t = 0; t < 3 * HZ - 36; t += 26) {
    const aims = [RACK.y, heights[t], heights[t + 35]];
    for (const [i, y] of aims.entries()) {
        const game = new Dojang({ mode: 'moving' });
        try {
            let f;
            for (let j = 0; j <= t + HZ; j++) {
                f = tick(game, j === t ? aim(y) : undefined);
                if (f.boards.last?.finished || f.boards.misses) break;
            }
            scores[i] += f.boards.streak;
        } finally {
            game.free();
        }
    }
}
assert.ok(scores[2] > scores[0] && scores[2] > scores[1], JSON.stringify(scores));
console.log('Moving board physical streak, rearm, miss recovery and lead aim (fixed/current/ahead)', scores);
