import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';

await READY;

// Every run starts a fresh practice world. Only normal inputs move the
// player and bag. Aim once at the near face; do not chase it after launch.
function strike(sequence, height, moveSeconds = 0, offset = 0) {
    const game = new Dojang();
    try {
        const dt = 1 / HZ;
        const move = Math.round(Math.abs(moveSeconds) * HZ);
        const settle = Math.round(0.18 * HZ);
        let f,
            sent = 0,
            delay = 0,
            distance;
        let peak = -Infinity,
            reach = -Infinity,
            sideways = -Infinity;
        for (let tick = 0; tick < 4 * HZ; tick++) {
            let attack = null,
                x = 0;
            if (sent < 3 && (!f || (f.last?.id === sent && (!f.phase || f.phase >= 0.85)))) {
                // Use equal settling time after movement to compare reach.
                if (sent === 2 && delay++ < move + settle) {
                    if (delay <= move) x = Math.sign(moveSeconds);
                } else {
                    const target = {
                        x: f ? f.bag.x - 0.252 : 0.328,
                        y: sent === 2 ? height : 1.29,
                        z: f ? f.bag.z + (sent === 2 ? offset : 0) : 0,
                    };
                    if (sent === 2) distance = target.x - f.root[0];
                    attack = { kind: sequence[sent++] === '평' ? 'light' : 'heavy', target };
                }
            }
            f = game.advance({ dt, x, z: 0, attack });
            if (f.last?.id !== 3) continue;
            const foot = f.parts[f.last.side === 1 ? 5 : 8][0];
            if (f.phase >= 0.34 && f.phase < 0.72) {
                peak = Math.max(peak, foot.y);
                reach = Math.max(reach, foot.x - f.root[0]);
                sideways = Math.max(sideways, Math.sign(offset) * (foot.z - f.root[2]));
            }
            if (!f.phase) break;
        }
        assert.equal(f.last?.id, 3, sequence);
        assert.equal(f.phase, 0, sequence);
        assert.ok([distance, peak, reach, sideways].every(Number.isFinite));
        assert.equal(f.hits, 2 + Number(f.last.hit), sequence + ' must count each contact once');
        if (f.last.hit) assert.ok(f.last.impulse > 0);
        return {
            technique: f.last.technique,
            height,
            distance,
            offset,
            peak,
            reach,
            sideways,
            impact: f.last.impact?.y,
        };
    } finally {
        game.free();
    }
}

for (const [sequence, technique] of [
    ['평강평', 'narae'],
    ['평강강', 'tornado'],
    ['강강평', 'hook'],
]) {
    const strikes = [0.05, -0.1, -0.32].map((move) => [1.05, 1.65].map((height) => strike(sequence, height, move)));
    const misses = [-2, 2].map((z) => strike(sequence, 1.29, 0, z));
    const cases = [...strikes.flat(), ...misses];
    console.table(
        cases.map((row) =>
            Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v])),
        ),
    );
    for (const s of cases) assert.equal(s.technique, technique);
    const [near, mid, far] = strikes;
    // For a waist-to-head change, the foot and its actual impact should
    // each cover at least half of the requested vertical displacement.
    for (const [low, high] of strikes) {
        const minLift = (high.height - low.height) / 2;
        assert.ok(high.peak > low.peak + minLift, technique + ' must lift the striking foot for a high aim');
    }
    for (const [low, high] of [near, mid]) {
        for (const s of [low, high]) {
            assert.ok(Number.isFinite(s.impact), technique + ' cannot reach the bag');
            assert.ok(Math.abs(s.height - s.impact) < 0.25, technique + ' contact is off target');
        }
        assert.ok(
            high.impact > low.impact + (high.height - low.height) / 2,
            technique + ' contact height must respond to aim',
        );
    }
    assert.ok(near[0].distance < mid[0].distance && mid[0].distance < far[0].distance);
    assert.ok(far[0].reach > near[0].reach, technique + ' must extend farther at long range');
    for (const s of [...far, ...misses])
        assert.equal(s.impact, undefined, technique + ' must not home in on missed targets');
    for (const s of misses) assert.ok(s.sideways > 0.3, technique + ' must turn towards the requested side');
}
