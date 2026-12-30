import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';

await READY;
const tick = (game, input = {}) => game.advance({ dt: 1 / HZ, x: 0, z: 0, ...input });
const kick = (rack, kind = 'light', dy = 0, dz = 0) => ({
    kind,
    target: { x: rack.x, y: rack.y + dy, z: rack.z + dz },
});

function trial({ move = 0, kind = 'light', best = 0, dy = 0, dz = 0 } = {}) {
    const game = new Dojang({ mode: 'break', best });
    try {
        const initial = game.snapshot().boards;
        for (let i = 0; i < Math.abs(move); i++) tick(game, { x: Math.sign(move) });
        for (let i = 0; i < 22; i++) tick(game);
        let f = tick(game, { attack: kick(initial, kind, dy, dz) });
        assert.equal(f.boards.attempt, 0, 'input must not break boards before contact');
        let first, firstScore;
        for (let i = 0; i < HZ; i++) {
            f = tick(game);
            const b = f.boards;
            if (!b.last) continue;
            assert.equal(f.hits, 1, 'all fragments belong to one kick');
            assert.equal(b.attempt, 1);
            if (!first) {
                first = b.last;
                firstScore = first.score;
            }
            assert.equal(first.score, firstScore, 'published contact history must not mutate');
            assert.equal(b.last.marks.length, b.last.score);
            assert.equal(b.last.total, initial.count);
            assert.equal(b.broken, b.ready ? 0 : b.last.score);
            for (const [index, point] of b.last.marks.entries()) {
                assert.ok(Math.abs(point.x - (b.x + b.spacing * index)) < 1e-5, 'sheet order');
                assert.ok(
                    Math.abs(point.y - b.y) <= b.height / 2 + 1e-5 && Math.abs(point.z - b.z) <= b.width / 2 + 1e-5,
                );
                assert.ok(point.time >= (b.last.marks[index - 1]?.time ?? first.time) && point.time <= f.clock);
            }
            if (b.ready) break;
        }
        assert.equal(f.boards.ready, true);
        const { last } = f.boards;
        if (last) {
            assert.equal(last.finished, true);
            assert.ok(f.clock - last.time < 0.5);
            assert.equal(f.stamina, 100);
            assert.equal(f.chain, '');
            assert.equal(f.boards.best, Math.max(last.score, best));
            assert.equal(last.record, last.score > best);
            if (last.stop) assert.ok(Math.abs(last.stop.x - initial.x - initial.spacing * last.score) < 1e-5);
        }
        return f.boards;
    } finally {
        game.free();
    }
}

const mid = trial(),
    short = trial({ move: 10 }),
    long = trial({ move: -6 }),
    far = trial({ move: -20 }),
    high = trial({ dy: 0.51 });
assert.equal(mid.count, 7);
assert.ok(mid.last.score >= 1 && mid.last.score < 7 && mid.last.stop);
assert.ok(mid.last.score > long.last.score, 'distance changes depth');
assert.equal(far.last, null, 'a kick out of reach cannot score');
assert.equal(high.last, null, 'a kick above the rack cannot score');
assert.equal(short.last.score, 7);
assert.equal(short.count, 8, 'next clear adds exactly one board');
const full = trial({ move: 10, best: 9 });
assert.equal(full.last.total, 10);
assert.equal(full.last.score, 10, 'a legal strike can reach the back sheet');
assert.equal(full.count, 10);
assert.ok(!trial({ best: 10, kind: 'heavy' }).last.record);

const game = new Dojang({ mode: 'break' });
try {
    for (let i = 0; i < 100; i++) tick(game, { x: 1, jump: i === 9 });
    assert.equal(game.snapshot().boards.attempt, 0, 'moving, jumping or landing are not kicks');
} finally {
    game.free();
}

const replay = new Dojang({ mode: 'break' });
try {
    const attack = kick(replay.snapshot().boards);
    let f = tick(replay, { attack }),
        sent = false;
    for (let i = 0; i < 2 * HZ; i++) {
        const queue = !sent && !!f.boards.last && !f.boards.ready;
        f = tick(replay, queue ? { attack } : {});
        if (queue) {
            sent = true;
            assert.equal(f.queued, true);
        }
        if (f.last?.id === 2) {
            assert.equal(f.combo, '평', 'no chain carried through the freshly loaded rack');
            assert.equal(f.boards.ready, true);
            break;
        }
    }
    assert.equal(f.last.id, 2, 'a buffered retry executes when the first leg is recovered');
} finally {
    replay.free();
}
console.log(
    'Board contact, depth, score, rearming and queued retry passed.',
    mid.last.score,
    short.last.score,
    long.last.score,
    full.last.score,
);
