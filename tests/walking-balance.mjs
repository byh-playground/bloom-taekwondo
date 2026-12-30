import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { ChaseView } from '../src/dojang/chase-view.js';

await READY;
globalThis.innerWidth = 844;
globalThis.innerHeight = 390;

function walk(mode, direction, finish) {
    const world = new Dojang({ mode });
    const camera = new ChaseView(),
        focus = new Vector3(),
        eye = new Vector3();
    const tilts = [];
    let lowest = Infinity,
        travel = 0;
    try {
        let f = world.snapshot();
        for (let i = 0; i < 112; i++) {
            const sign = i < 53 ? 1 : finish;
            const axes = { x: Math.cos(direction) * sign, z: Math.sin(direction) * sign };
            if (f.boards) camera.frame(f, focus, eye, 844 / 390);
            const input = f.boards ? camera.movement(axes) : axes;
            const previous = f.root;
            f = world.advance({ ...input, dt: 1 / 60 });
            travel += Math.hypot(f.root[0] - previous[0], f.root[2] - previous[2]);
            const hip = f.parts[0][0],
                chest = f.parts[1][0],
                head = f.parts[2][0];
            const tilt = (Math.atan2(Math.hypot(chest.x - hip.x, chest.z - hip.z), chest.y - hip.y) * 180) / Math.PI;
            tilts.push(tilt);
            lowest = Math.min(lowest, head.y);
            assert.ok(!f.recovery, 'ordinary strides must not knock down the fighter');
        }
    } finally {
        world.free();
    }
    const peak = Math.max(...tilts);
    assert.ok(peak < 45 && lowest > 1.05, JSON.stringify({ mode, direction, finish, peak, lowest }));
    assert.ok(travel > 1, 'do not prevent folding by disabling movement');
    return tilts;
}
// Hold, brake, then reverse on every screen axis. Check the actual articulated
// pose, not the controller's target lean. A held orbit must still shift weight.
for (let i = 0; i < 8; i++) {
    for (const finish of [1, 0, -1]) {
        const tilts = walk('moving', (i * Math.PI) / 4, finish);
        if (i === 0 && finish === 1) {
            const stride = tilts.slice(30);
            assert.ok(Math.max(...stride) - Math.min(...stride) > 2);
            console.log('Moving orbit peak tilt', Math.max(...tilts).toFixed(1));
        }
    }
}
for (const direction of [Math.PI / 2, Math.PI, -Math.PI / 2]) walk('practice', direction, 1);
console.log('Walking: eight directions, braking, reversal, wall approach and torso motion passed.');
