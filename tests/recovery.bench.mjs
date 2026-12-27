import assert from 'node:assert/strict';
import { READY, HZ } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
const times = [];
for (const state of ['idle', 'strafe', 'jump', 'kick']) {
    for (let i = 0; i < 8; i++) {
        const game = createDojang(),
            angle = ((i + 0.37) * Math.PI) / 4;
        let down = null,
            rise = null,
            up = null;
        try {
            for (let tick = -50; tick < 7 * HZ; tick++) {
                const f = game.advance({
                    dt: 1 / HZ,
                    x: 0,
                    z: state === 'strafe' && tick < 0 ? 0.65 : 0,
                    jump: state === 'jump' && tick === -35,
                    push: tick === 0 ? { x: 10 * Math.cos(angle), z: 10 * Math.sin(angle) } : null,
                    target: (state === 'kick' && tick === -37) || tick === 16 ? { x: 0.328, y: 1.29, z: 0 } : null,
                });
                if (tick < 0) continue;
                const hip = f.parts[0][0],
                    chest = f.parts[1][0];
                if (tick === 0) assert.equal(f.recovery, 'impact');
                assert.ok(!f.queued && !f.phase);
                if (f.groundedFall && hip.y < 0.4 && chest.y < 0.46) down ??= tick;
                if (f.recovery === 'rise') rise ??= tick;
                if (!f.recovery && hip.y > 0.85 && chest.y > 1.05) {
                    up = tick;
                    break;
                }
            }
            assert.ok(down !== null && rise !== null && up !== null, JSON.stringify({ state, i, down, rise, up }));
            assert.ok(rise - down >= 0.9 * HZ && up - rise >= 1.25 * HZ);
            times.push(up / HZ);
        } finally {
            game.free();
        }
    }
}
console.log({
    getUps: times.length,
    meanSeconds: times.reduce((a, b) => a + b) / times.length,
    maxSeconds: Math.max(...times),
});
