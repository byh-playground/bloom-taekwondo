import { TurnReview } from './turn-review.mjs';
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

// Measure the published rigid bodies, including IK, drive lag and actual bag contact.
for (const sequence of ['H', 'L', 'LL', 'LH', 'LHH', 'HHL', 'HLL']) {
    const game = new Dojang();
    try {
        let frame,
            sent = 0,
            delay = 0,
            slope,
            start,
            end;
        const review = new TurnReview(sequence);
        const lateral = [],
            path = [];
        let hitIndex;
        for (let tick = 0; tick < 4 * HZ; tick++) {
            let attack = null;
            if (
                sent < sequence.length &&
                (!frame || (frame.last?.id === sent && (!frame.phase || frame.phase >= 0.85))) &&
                (sent !== 2 || delay++ >= Math.round(0.18 * HZ))
            ) {
                attack = {
                    kind: sequence[sent++] === 'H' ? 'heavy' : 'light',
                    target: { x: frame ? frame.bag.x - 0.252 : 0.328, y: 1.29, z: frame ? frame.bag.z : 0 },
                };
            }
            if (attack && sent === sequence.length) review.aim(frame, attack.target);
            frame = game.advance({ dt: 1 / HZ, x: 0, z: 0, attack });
            if (frame.last?.id !== sequence.length) continue;
            review.sample(frame);
            const i = frame.last.side === 1 ? 5 : 8,
                foot = frame.parts[i][0],
                shin = frame.parts[i - 1][0];
            if (frame.phase) {
                // Default camera elevation (3.3:10). Split at actual contact, not clip time.
                if (frame.last.hit) hitIndex ??= path.length;
                path.push([foot.x - frame.root[0], (foot.y - 0.33 * (foot.z - frame.root[2])) / Math.hypot(1, 0.33)]);
            }
            if (frame.phase >= 0.4 && frame.phase < 0.72) {
                lateral.push(frame.last.side * (foot.z - frame.parts[0][0].z));
                start ??= { x: foot.x - frame.root[0], y: foot.y };
                if (frame.phase >= 0.6) end ??= { x: foot.x - frame.root[0], y: foot.y };
            }
            if (frame.last.hit)
                slope ??= (Math.atan2(foot.y - shin.y, Math.hypot(foot.x - shin.x, foot.z - shin.z)) * 180) / Math.PI;
            if (!frame.phase) break;
        }
        review.verify();
        assert.ok(Number.isFinite(slope), sequence + ' must hit');
        const width = Math.max(...lateral) - Math.min(...lateral);
        if (['H', 'L', 'LL'].includes(sequence)) {
            assert.ok(Math.abs(slope) < 25 && width < 0.3, sequence + ' side kick must extend level');
            assert.ok(end.x - start.x > Math.abs(end.y - start.y), sequence + ' must drive forward');
        } else {
            const direction = ['HHL', 'HLL'].includes(sequence) ? -1 : 1;
            for (const [name, points, minimum] of [
                ['attack', path.slice(0, hitIndex + 1), 0.5],
                ['return', path.slice(hitIndex), 0.14],
            ]) {
                const [x, y] = points[0],
                    [a, b] = points.at(-1);
                const length = Math.hypot(a - x, b - y);
                const deviation = points.map(([u, v]) => ((v - y) * (a - x) - (u - x) * (b - y)) / length);
                assert.ok(
                    Math.max(...deviation) > minimum && Math.min(...deviation) > -0.1,
                    sequence + ' ' + name + ' must arc around the chord',
                );
            }
            assert.ok(
                width > 0.45 && direction * (lateral[0] - lateral.at(-1)) > 0.25,
                sequence + ' must sweep across the target',
            );
        }
    } finally {
        game.free();
    }
}
