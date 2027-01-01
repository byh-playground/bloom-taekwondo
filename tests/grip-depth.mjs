import assert from 'node:assert/strict';
import { Vector3, Quaternion } from 'three';
import { JudoMatch, READY, HZ, TUNING } from '../src/judo/simulation/world.js';

await READY;
const local = (point, body) =>
    new Vector3().copy(point).sub(body.translation()).applyQuaternion(new Quaternion().copy(body.rotation()).invert());
const m = new JudoMatch();
const step = (x) => ({ move: new Vector3(x, 0, 0) });
let prev = m.snapshot();
let sleeveFirst = false;
let crossedElbow = false;
for (let tick = 0; tick < 120; tick++) {
    const before = m.player.root.distanceTo(m.opponent.root);
    const snap = m.step(step(1.85), step(-1.85));
    for (const [i, d] of snap.depths.entries()) {
        assert.ok(d >= 0 && d <= 1);
        if (!prev.grips[i] || !snap.grips[i]) assert.equal(d, 0);
        else {
            assert.ok(d >= prev.depths[i] && d <= prev.depths[i] + TUNING.gripAdvance / HZ + 1e-8);
            if (before >= 0.85) assert.equal(d, prev.depths[i]);
        }
        if (!snap.grips[i]) continue;
        const receiver = i < 2 ? m.opponent : m.player;
        const [palm, endpoint] = m.gripSegment(i);
        if (i % 2) {
            if (!snap.grips[i - 1] && d === 0) {
                assert.ok(local(endpoint, receiver.bodies[10]).y > 0);
                sleeveFirst = true;
            }
            if (d > 0.92) {
                assert.ok(local(endpoint, receiver.bodies[9]).y < 0);
                crossedElbow = true;
            }
        } else if (d > 0.95) {
            const collar = local(endpoint, receiver.bodies[1]);
            assert.ok(collar.x < 0 && collar.y > 0.22);
            assert.ok(local(palm, receiver.bodies[1]).y > 0.2);
        }
    }
    prev = snap;
}
assert.ok(sleeveFirst && crossedElbow);
assert.ok(prev.depths.every((d) => d > 0.9));
assert.equal(m.player.falls + m.opponent.falls, 0);
m.reset();
assert.deepEqual(m.snapshot().depths, [0, 0, 0, 0]);
console.log('cuff to upper arm and lapel to back collar passed');
