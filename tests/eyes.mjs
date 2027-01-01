import assert from 'node:assert/strict';
import { HitExpression } from '../src/shared/character/eyes.js';

const face = new HitExpression();
for (const [kind, duration] of [
    ['light', 0.32],
    ['heavy', 0.5],
]) {
    const other = kind === 'light' ? 'heavy' : 'light';
    face.sample(1, '', false, 0, kind);
    assert.equal(face[kind], 1);
    assert.equal(face[other], 0);
    face.sample(1 + duration * 0.7, '', false, duration * 0.7, kind);
    assert(face[kind] > 0 && face[kind] < 1);
    face.sample(1 + duration, '', false, duration, kind);
    assert.equal(face[kind], 0);
}
face.sample(2, 'fall', false, 0.1, 'heavy');
assert.equal(face.spiral, 1);
assert.equal(face.heavy, 0);
face.sample(2.14, 'rise', false, 0.6, 'heavy');
assert(Math.abs(face.spiral - 0.5) < 1e-6);
face.sample(2.3, 'rise', false, 1, 'heavy');
assert.equal(face.spiral, 0);
face.sample(3, 'fall', true, 0, 'heavy');
assert(face.ko && !face.spiral && !face.heavy);
face.reset();
face.sample(0, '', false, Infinity, 'heavy');
assert(!face.light && !face.heavy && !face.ko && !face.spiral);
console.log('Hit expression timing, recovery, KO priority and reset passed.');
