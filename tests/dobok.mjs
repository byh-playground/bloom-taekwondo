import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { DobokGeometry } from '../src/shared/character/dobok.js';
import data from '../src/controller.json' with { type: 'json' };

const cloth = new DobokGeometry();
const parts = data.model.rig.map(({ rest }) => ({
    position: new Vector3().fromArray(rest),
    quaternion: new Quaternion().fromArray(rest, 3),
}));
const original = JSON.stringify(parts);
cloth.pose(parts);
assert.equal(JSON.stringify(parts), original);
const { position, normal } = cloth.attributes;
const edges = Array.from({ length: position.count }, () => new Set());
const indices = cloth.index.array;
for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
        const a = indices[i + j],
            b = indices[i + ((j + 1) % 3)];
        assert.notEqual(a, b);
        assert(!edges[a].has(b), 'duplicate directed edge');
        edges[a].add(b);
    }
}
const connected = new Set([0]);
for (const a of connected) {
    for (const b of edges[a]) {
        assert(edges[b].has(a), 'open seam or reversed triangle');
        connected.add(b);
    }
}
assert.equal(connected.size, position.count, 'disconnected garment');
const before = position.array.slice();
parts[4].quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
cloth.pose(parts);
assert.notDeepEqual(position.array, before);
assert(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
console.log('One closed dobok surface follows the pose without mutating rig transforms.');

// With a loaded grip, the hand can move out of line with the forearm.
// Each terminal ring still surrounds its own wrist or ankle.
for (const index of [5, 8, 11, 14]) {
    const end = parts[index];
    end.position.x += 0.055;
    const expected = new Vector3(0, index < 9 ? -0.066 : -0.032, 0).applyQuaternion(end.quaternion).add(end.position);
    cloth.pose(parts, true);
    const cap = cloth.ranges.findLast((range) => range.part === index - 1);
    const rim = new Set(indices.slice(cap.start, cap.end));
    const center = new Vector3();
    for (const id of rim) center.add(new Vector3().fromBufferAttribute(position, id));
    assert.ok(center.divideScalar(rim.size).distanceTo(expected) < 1e-5);
    assert.ok(normal.array.every(Number.isFinite));
}
