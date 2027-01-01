import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import assert from 'node:assert/strict';

await READY;
const TICK = 1 / 120;
const MEAN = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const SLIDE = [],
    SPEED = [],
    OFFSET = [],
    HITS = [],
    HEIGHTS = [],
    COST = process.argv.includes('--measure') ? [] : null,
    STABLE = [];
for (let a = 0; a < 8; a++) {
    const GAME = new Dojang();
    const ANGLE = ((a + 0.5) * Math.PI) / 4;
    let previous;
    for (let i = 0; i < 124; i++) {
        const F = GAME.advance({ dt: TICK, x: Math.cos(ANGLE), z: Math.sin(ANGLE) });
        if (i > 24) {
            for (const J of [5, 8]) {
                const B = F.parts[J][0],
                    C = previous.parts[J][0];
                if (B.y < 0.083 && C.y < 0.083) {
                    SLIDE.push(Math.hypot(B.x - C.x, B.z - C.z) / TICK);
                }
            }
        }
        previous = F;
    }
    GAME.free();
}
for (let j = 0; j < 12; j++) {
    const GAME = new Dojang();
    let previous,
        landing = 0,
        top = 0,
        lastOutside = -1;
    const VY = [],
        ERROR = [];
    for (let i = 0; i < 270; i++) {
        const START = COST && performance.now();
        const F = GAME.advance({
            dt: TICK,
            x: landing && i < 163 && previous.root[0] < -0.65 ? 0.55 : 0,
            z: i < 12 ? ((j % 3) - 1) * 0.82 : 0,
            jump: i === 0,
            target:
                i === 2 + Math.floor(j / 3) * 5
                    ? { x: 0.328, y: 1.68, z: 0 }
                    : i === 172
                      ? { x: 0.328, y: 1.29, z: 0 }
                      : null,
        });
        if (COST) COST.push(performance.now() - START);
        top = Math.max(top, F.root[1]);
        if (top > 0.4 && !F.airborne && !landing) {
            landing = i;
        }
        if (landing && i < 172) {
            const B = F.parts[0][0],
                C = previous.parts[0][0];
            VY.push((B.y - C.y) / TICK);
            ERROR.push(Math.hypot(B.x - F.root[0], B.z - F.root[2]));
            if (Math.abs(B.y - 0.944) > 0.025 || ERROR.at(-1) > 0.04) {
                lastOutside = i;
            }
        }
        previous = F;
    }
    GAME.free();
    assert.ok(landing > 0 && landing < 172 && VY.length && previous.last.id === 2);
    assert.ok(!previous.airborne && previous.parts[0][0].y > 0.8);
    HITS.push(previous.hits);
    HEIGHTS.push(top);
    STABLE.push(Math.min(172 - landing, 172 - lastOutside - 1) * 1000 * TICK);
    SPEED.push(Math.sqrt(MEAN(VY.map((x) => x * x))));
    OFFSET.push(MEAN(ERROR));
}
console.log(
    JSON.stringify({
        nearFloorSamples: SLIDE.length,
        footSpeed: MEAN(SLIDE),
        hits: HITS.reduce((a, b) => a + b),
        jumpHeight: MEAN(HEIGHTS),
        stableMsBeforeNextInput: MEAN(STABLE),
        verticalRms: MEAN(SPEED),
        horizontalError: MEAN(OFFSET),
        p95Ms: COST?.sort((a, b) => a - b)[Math.floor(0.95 * COST.length)],
    }),
);
// Step back into range after landing. Both real contacts are required.
assert.ok(HITS.every((x) => x === 2));
assert.ok(HEIGHTS.every((x) => x > 0.85 && x < 1.55));
assert.ok(MEAN(SLIDE) < 1.6 && MEAN(OFFSET) < 0.05);
