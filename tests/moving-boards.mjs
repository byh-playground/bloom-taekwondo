import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { RackTravel } from '../src/dojang/rack-travel.js';
import {
    MOVING_COUNT,
    MOVING_MIN_X,
    MOVING_MAX_X,
    MOVING_RISE,
    MOVING_SWAY,
    MOVING_STANDOFF,
    RACK,
} from '../src/dojang/board-spec.js';
import { ROUND_SECONDS } from '../src/dojang/board-arcade.js';

await READY;
const dt = 1 / HZ;
const kick = ({ x, y, z }) => ({ kind: 'light', target: { x, y, z } });
const tick = (game, attack) => game.advance({ dt, x: 0, z: 0, attack });

// The carriage must stay where the foot hit it until recovery. A missed
// follow-up does not relocate the target or invent another contact.
const game = new Dojang({ mode: 'moving', best: 31 });
try {
    let f = game.snapshot(),
        held = 0,
        missed = 0;
    assert.equal(f.boards.moving, true);
    assert.equal(f.boards.count, MOVING_COUNT);
    assert.equal(f.boards.last, null);
    for (let i = 0; i < 3 * HZ; i++) {
        const before = f.boards;
        f = tick(game, i === 0 || i === 2 * HZ ? kick(before) : null);
        const b = f.boards;
        assert.ok(Math.hypot(b.x - before.x, b.y - before.y, b.z - before.z) < 0.06);
        for (const axis of ['x', 'y', 'z']) assert.equal(b[axis], f.bag[axis]);
        if (!b.ready) {
            held++;
            assert.deepEqual(b.last.center, { x: b.x, y: b.y, z: b.z });
            assert.equal(b.streak, 1);
            assert.equal(b.last.streak, 1);
            assert.equal(b.last.record, false);
            for (const [j, mark] of b.last.marks.entries()) {
                assert.ok(Math.abs(mark.x - b.x - j * b.spacing) < 1e-5);
                assert.ok(Math.abs(mark.y - b.y) <= b.height / 2 + 1e-5);
                assert.ok(Math.abs(mark.z - b.z) <= b.width / 2 + 1e-5);
            }
        }
        if (b.misses !== before.misses) {
            missed++;
            assert.ok(f.phase > 0.65 && !f.last.hit);
            assert.equal(b.last.id, 1);
            assert.equal(b.streak, 0);
        }
    }
    assert.equal(missed, 1);
    assert.ok(held > 12);
    assert.equal(f.boards.best, 31);
    assert.equal(f.boards.attempt, 1);
    assert.ok(f.boards.x - f.root[0] > 1.5 && Math.abs(f.boards.z - f.root[2]) > 0.75);
} finally {
    game.free();
}

const edge = new Dojang({ mode: 'moving' });
try {
    let f;
    for (let i = 0; i < 155; i++) f = tick(edge, i === 30 ? kick({ ...RACK, y: 1.5, z: -0.26 }) : undefined);
    assert.equal(f.boards.last.score, 0);
    assert.equal(f.boards.attempt, 1);
    assert.equal(f.boards.misses, 0);
    assert.equal(f.boards.arcade.score, 0);
    assert.equal(f.boards.travelling, false);
    assert.equal(f.boards.last.record, false);
} finally {
    edge.free();
}

// Traverse every stage and more than a complete loop. Displacements are
// bounded even when the stand changes lanes or the player clears early.
const rail = new RackTravel();
let prior = RACK;
for (const stage of [1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4]) {
    rail.resume(true);
    assert.ok(rail.travelling);
    let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
    for (let i = 0; i < 3 * HZ; i++) {
        const p = rail.step(dt, stage);
        assert.ok(Math.hypot(p.x - prior.x, p.y - prior.y, p.z - prior.z) < 0.065, 'no teleport');
        assert.ok(p.x >= MOVING_MIN_X && p.x <= MOVING_MAX_X);
        assert.ok(Math.abs(p.y - RACK.y) <= MOVING_RISE);
        assert.ok(Math.abs(p.z) <= MOVING_SWAY);
        if (i >= 2 * HZ) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minZ = Math.min(minZ, p.z);
            maxZ = Math.max(maxZ, p.z);
        }
        prior = { ...p };
    }
    assert.equal(rail.travelling, false);
    assert.ok(maxX - minX > 0.04 && maxZ - minZ > 0.04, 'keep moving within a lane');
}

function play(track) {
    const world = new Dojang({ mode: 'moving' });
    try {
        let frame = world.snapshot(),
            next = 0,
            maxX = -Infinity,
            minZ = Infinity,
            maxZ = -Infinity;
        const centres = [];
        for (let t = 0; t < 60 * ROUND_SECONDS; t++) {
            const b = frame.boards,
                aim = b.travelling ? b.destination : b;
            const dx = aim.x - frame.root[0] - MOVING_STANDOFF,
                dz = aim.z - frame.root[2],
                distance = Math.hypot(dx, dz);
            const busy = frame.recovery || frame.phase;
            const fire = track ? !busy && b.ready && !b.travelling && t >= next && distance < 0.22 : t % 20 === 0;
            if (fire) next = t + 42;
            const move = !track || busy || fire || distance < 0.095 ? 0 : Math.min(1, distance * 2.7) / distance;
            frame = world.advance({ dt: 1 / 60, x: dx * move, z: dz * move, attack: fire ? kick(b) : null });
            if (frame.boards.attempt !== b.attempt) centres.push(frame.boards.last.center);
            maxX = Math.max(maxX, frame.root[0]);
            minZ = Math.min(minZ, frame.root[2]);
            maxZ = Math.max(maxZ, frame.root[2]);
        }
        return { score: frame.boards.arcade.score, stage: frame.boards.arcade.stage, centres, maxX, minZ, maxZ };
    } finally {
        world.free();
    }
}
const idle = play(false),
    moving = play(true);
assert.ok(idle.score <= MOVING_COUNT && idle.stage === 1, 'standing taps cannot farm the moving board');
assert.ok(moving.stage >= 2 && moving.score > idle.score);
assert.ok(
    moving.maxX > 1 && moving.minZ < -0.5 && moving.maxZ > 0.5,
    'player must be able to cross the old fixed wall and return',
);
assert.ok(moving.centres.some((p) => p.x > 1.8 && p.z > 0.65));
assert.ok(moving.centres.some((p) => p.z < -0.65));
console.log(
    'Moving board contact, pursuit, and no stationary farming. First 25s at rest / tracking',
    idle.score,
    moving.score,
);
