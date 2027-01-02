import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { FruitLab, FruitEdgeSweep } from '../src/sword/simulation/fruit.js';
import { FruitShape } from '../src/sword/simulation/fruit-shape.js';
import { HZ, READY, GUARD, LENGTH } from '../src/sword/simulation/world.js';

await READY;
const run = (lab, ticks) => {
    for (let i = 0; i < ticks; i++) lab.step();
};
const hover = (lab, x, y) => lab.input('hover', { x, y });
const first = new FruitLab();
run(first, HZ);
hover(first, 0.4, 0);
first.input('light');
run(first, HZ);
assert.equal(first.score[0], 0, 'guard click cannot score');
hover(first, -1.2, 0);
run(first, 30);
first.input('light');
for (let n = 0; n < HZ && !first.fruits[0].pieces; n++) first.step();
assert.equal(first.score[0], 1, 'real outside cut scores');
let frame = first.snapshot().fruit;
assert.equal(frame.target.whole, null);
assert.equal(frame.target.pieces.length, 2);
const pose = frame.target.pieces;
run(first, 35);
frame = first.snapshot().fruit;
assert.notDeepEqual(frame.target.pieces, pose, 'physical fragments move after split');
assert.equal(first.score[0], 1);
const shape = FruitShape.cut(frame.target.radius, frame.target.point, frame.target.normal);
for (const { skin, flesh } of shape) {
    assert.ok(skin.length > 0 && flesh.length > 0);
    for (let i = 0; i < flesh.length; i += 3) {
        assert.ok(Math.abs(new Vector3().fromArray(flesh, i).sub(frame.target.point).dot(frame.target.normal)) < 1e-5);
    }
}
first.world.free();

// Three reported-visible contacts previously failed the body-sized
// severing requirements despite penetrating the actual apple during a swing.
for (const [kind, x, y] of [
    ['light', 0, 1.2],
    ['light', 1, 0.9],
    ['heavy', 1, 0.9],
]) {
    const lab = new FruitLab();
    run(lab, HZ);
    hover(lab, x, y);
    run(lab, 30);
    lab.input(kind);
    run(lab, 100);
    assert.equal(lab.score[0], 1, 'a real upper or diagonal sweep through the apple must cut');
    lab.world.free();
}

// Geometry fixture: measured blade line and radius, no enlarged hitbox.
// Neither inactive movement, a graze, low speed, nor flat contact may score.
function spherePass({ speed, depth, active = true, flat = false }) {
    const radius = 0.18;
    const center = new Vector3(0.5, 0, 0),
        hand = new Vector3(0, 0, -0.3);
    const collider = {
        radius: () => radius,
        halfHeight: () => 0,
        translation: () => center,
        rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
        isEnabled: () => true,
    };
    const blade = {
        body: { translation: () => hand },
        direction: () => new Vector3(1, 0, 0),
        attack: { center: new Vector3(1, 0, 0), axis: flat ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1) },
        foe: { bodies: [{ isEnabled: () => true, collider: () => collider }] },
    };
    const sweep = new FruitEdgeSweep(GUARD, LENGTH, HZ);
    sweep.sample(blade, false);
    const end = depth - radius;
    while (hand.z < end) {
        hand.z = Math.min(end, hand.z + speed / HZ);
        const hit = sweep.sample(blade, active);
        if (hit) return hit;
    }
    return null;
}
assert.ok(spherePass({ speed: 14, depth: 0.12 }));
assert.ok(spherePass({ speed: 80, depth: 0.4 }), 'substep sweep may not tunnel through a small fruit');
assert.equal(spherePass({ speed: 14, depth: 0.12, active: false }), null);
assert.equal(spherePass({ speed: 14, depth: 0.012 }), null);
assert.equal(spherePass({ speed: 3, depth: 0.12 }), null);
assert.equal(spherePass({ speed: 14, depth: 0.12, flat: true }), null);

const expired = new FruitLab();
run(expired, Math.ceil(6.5 * HZ) + 1);
assert.equal(expired.index, 0, 'still in between-target wait');
assert.equal(expired.snapshot().fruit.target, undefined, 'expired fruit does not remain visible but immune');
assert.deepEqual(expired.snapshot().fruit.targets, []);
expired.world.free();

const pair = new FruitLab();
run(pair, 3 * 876);
assert.equal(pair.fruits.length, 2);
hover(pair, -1.2, 0);
run(pair, 30);
pair.input('heavy');
run(pair, 100);
assert.equal(pair.score[0], 2, 'one continuous real stroke cuts two separate fruits');
assert.ok(pair.fruits.every((f) => f.pieces.length === 2));
pair.world.free();

const passive = new FruitLab();
const radii = new Set(),
    kinds = new Set();
for (let i = 0; i < HZ * 80 && !passive.finished; i++) {
    for (const f of passive.fruits) {
        radii.add(f.recipe.radius);
        kinds.add(f.recipe.kind);
    }
    passive.step();
}
assert.ok(passive.finished);
assert.equal(passive.score[0], 0);
assert.equal(passive.snapshot().fruit.total, 11);
assert.ok(radii.size >= 5);
assert.deepEqual([...kinds], ['fixed', 'moving', 'falling']);
passive.world.free();
// Exercise the complete challenge with ordinary pointer and strike commands.
// In particular a moving or falling target must not be a purely visual gimmick.
const active = new FruitLab();
const cutKinds = new Set();
let next = 0;
for (let t = 0; t < HZ * 80 && !active.finished; t++) {
    if (!active.blades[0].attack && t >= next) {
        hover(active, -1.2, 0);
        active.input('heavy');
        next = t + 110;
    }
    active.step();
    for (const fruit of active.fruits) if (fruit.pieces) cutKinds.add(fruit.recipe.kind);
}
assert.ok(active.finished);
assert.deepEqual([...cutKinds], ['fixed', 'moving', 'falling']);
assert.ok(active.score[0] >= 8 && active.score[0] <= active.snapshot().fruit.total);
active.world.free();

console.log(
    'Fruit: guard rejection, real single/multi cut, physical split/caps, passive timeout, varied sizes/motion passed',
);
