import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { REFERENCE } from './turn-reference.mjs';

const mirror = [0, 1, 2, 6, 7, 8, 3, 4, 5, 12, 13, 14, 9, 10, 11];
const views = [0, Math.PI / 4, Math.PI / 2];
const up = new Vector3(0, 1, 0);

// Measure published physics, not the IK targets. Each sample is paired with
// the source at the same phase, registered by pelvis, aim and kicking leg.
export class TurnReview {
    index = 0;
    errors = [0, 0, 0];
    contact = false;
    constructor(sequence) {
        this.id = { HHL: 'hook', LH: 'round', LHH: 'tornado' }[sequence];
    }
    aim(frame, target) {
        if (this.id) this.heading = Math.atan2(target.z - frame.root[2], target.x - frame.root[0]);
    }
    sample(frame) {
        const { id } = this;
        if (!id) return;
        const { last, parts, phase } = frame;
        assert.equal(last.technique, id);
        if (last.hit && !this.contact) {
            this.contact = true;
            const foot = last.side === 1 ? 5 : 8;
            const axis = (i) => up.clone().applyQuaternion(parts[i][1]);
            const knee = 180 - (axis(foot - 2).angleTo(axis(foot - 1)) * 180) / Math.PI;
            const contact = new Vector3().copy(last.impact).sub(parts[foot][0]).dot(axis(foot));
            const forward = new Vector3(1, 0, 0).applyQuaternion(parts[2][1]).setY(0);
            const aim = new Vector3().copy(last.impact).sub(parts[2][0]).setY(0);
            assert.ok(forward.angleTo(aim) < Math.PI / 4, id + ' head must turn to target');
            assert.ok(knee > 120, id + ' must extend before contact');
            assert.ok(id === 'hook' ? contact < -0.03 : contact > 0, id + ' striking surface');
        }
        if (this.index >= REFERENCE[id].length || phase < 0.18 + this.index * 0.0475) return;
        const reference = REFERENCE[id][this.index++];
        for (let i = 1; i < 15; i++) {
            const actual = new Vector3()
                .copy(parts[last.side === 1 ? i : mirror[i]][0])
                .sub(parts[0][0])
                .applyAxisAngle(up, this.heading);
            actual.z *= last.side;
            const { x, y, z } = actual.sub(new Vector3().fromArray(reference, 3 * (i - 1)).multiplyScalar(0.001));
            views.forEach((angle, j) => {
                const across = x * Math.sin(angle) - z * Math.cos(angle);
                const vertical = (y - 0.33 * (x * Math.cos(angle) + z * Math.sin(angle))) / Math.hypot(1, 0.33);
                this.errors[j] += Math.hypot(across, vertical);
            });
        }
    }
    verify() {
        if (!this.id) return;
        assert.ok(this.contact);
        assert.equal(this.index, REFERENCE[this.id].length);
        const cm = this.errors.map((e) => (100 * e) / (14 * this.index));
        console.log(
            this.id,
            'mean projected body centre distance (cm)',
            cm.map((v) => v.toFixed(1)),
        );
        assert.ok(
            cm.every((v) => v < 25),
            this.id + ' full pose diverged from source',
        );
    }
}
