import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
// Inject a chest strike during wind-up, extension and flight. A queued
// counter during knockdown must never fire by itself on recovery.
const travel = [];
for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * Math.PI) / 4;
    for (const tick of [12, 46, 83]) {
        const game = createDojang();
        try {
            let origin,
                moved = 0,
                down = false,
                recovered = false;
            for (let t = 0; t < tick + 7 * HZ; t++) {
                const f = game.advance({
                    dt: 1 / HZ,
                    x: 0,
                    z: 0,
                    jump: tick === 83 && t === 10,
                    target: t === 10 || t === tick + 6 ? { x: 0.328, y: tick === 83 ? 1.75 : 1.29, z: 0 } : null,
                    push: t === tick ? { x: 4.4 * Math.cos(angle), z: 4.4 * Math.sin(angle) } : null,
                });
                if (t < tick) continue;
                if (t === tick) {
                    origin = f.root;
                    assert.equal(f.recovery, 'impact');
                }
                moved = Math.max(moved, Math.hypot(f.root[0] - origin[0], f.root[2] - origin[2]));
                assert.ok(!f.phase && !f.queued && !f.airborne && f.last?.id === 1);
                down ||= f.groundedFall;
                if (!f.recovery) {
                    recovered = true;
                    break;
                }
            }
            assert.ok(down && recovered && moved > 0.08, JSON.stringify({ i, tick, moved, down, recovered }));
            travel.push(moved);
        } finally {
            game.free();
        }
    }
}
console.log({ interruptions: travel.length, meanTravel: travel.reduce((a, b) => a + b) / travel.length });
