import { MathUtils, Quaternion, Vector3 } from 'three';
import { MotionTrack } from '../../sdk/motion-matching.js';
import { solveTwoBone } from '../../sdk/kinematics.js';
import { TURN_FRAMES } from './turn-frames.js';
const up = new Vector3(0, 1, 0);
const direction = (q) => up.clone().applyQuaternion(q);
const { smoothstep: ease, lerp: mix } = MathUtils;

export class TurnPose {
    static sample(a) {
        const id = a?.technique ?? a?.clip.id;
        const rows = TURN_FRAMES[id];
        if (!rows) return null;
        const t = a.phase,
            k = a.clip.contact;
        const weight = MotionTrack.weight(t, 0.08, 0.32, 0.72, 0.96);
        if (!weight) return null;
        // Lead the drive slightly so the physical body reaches the pose on time.
        const phase = Math.min(1, t + 0.036);
        const frame = 20 * (phase < k ? phase / k : 1 + (phase - k) / (1 - k));
        const i = Math.min(39, Math.floor(frame));
        const rotations = Array.from({ length: 15 }, (_, j) => {
            const q = new Quaternion()
                .fromArray(rows[i], 4 * j)
                .normalize()
                .slerp(new Quaternion().fromArray(rows[i + 1], 4 * j).normalize(), frame - i);
            if (a.side < 0) {
                q.x *= -1;
                q.y *= -1;
            }
            return q;
        });
        return { rotations, weight, id };
    }

    // Rebuild segment centres from the parent joint, keeping the live rig lengths.
    static place(body, anchor, rotation) {
        body.rotation.copy(rotation);
        const half = direction(rotation).multiplyScalar(body.length / 2);
        body.center.copy(anchor).add(half);
        return body.center.clone().add(half);
    }

    static strike(a, root, pose, hip, ankle, foot) {
        const { rotations: q, weight: w, id } = pose;
        const side = a.side,
            t = a.phase,
            hook = id === 'hook';
        // Expose the heel for the hook. Round and tornado present the instep.
        const strike = MotionTrack.weight(t, 0.38, 0.51, 0.62, 0.73);
        const toe = hook
            ? new Vector3(-0.82, 0.55, -0.16 * side)
            : new Vector3(0.7, 0.45, side * (id === 'round' ? 0.05 : -0.12));
        const orient = new Quaternion().setFromUnitVectors(up, toe.normalize());
        const footQ = q[5].clone().slerp(orient, strike);
        foot.rotation.slerp(footQ, w);
        if (!hook) {
            const drive = MotionTrack.weight(t, 0.435, 0.535, 0.635, 0.73);
            ankle.x += drive * (id === 'round' ? 0.12 : 0.25);
        }
        const chamber = MotionTrack.weight(t, 0.23, 0.4, 0.465, 0.57);
        if (id === 'round') ankle.z += side * 0.12 * chamber;
        if (hook) {
            ankle.x = mix(
                ankle.x,
                MathUtils.clamp(Math.hypot(a.point.x - root.x, a.point.z - root.z) + 0.21, 0.71, 1.08),
                strike,
            );
            ankle.y = mix(ankle.y, a.point.y - root.y - 0.06, strike);
        }

        // Use the recorded knee opening to shorten the reach during chamber.
        const path = ankle.clone().sub(hip);
        const reach = 0.47 * direction(q[3]).add(direction(q[4])).length();
        path.setLength(mix(path.length(), Math.max(0.48, reach), (id === 'round' ? 0.5 : 0.66) * chamber));
        if (id === 'tornado') {
            path.multiplyScalar(1 - 0.18 * MotionTrack.weight(t, 0.27, 0.36, 0.45, 0.52));
        }
        const source = direction(q[3]).add(direction(q[4])).multiplyScalar(0.47);
        const load = MotionTrack.weight(t, 0.095, 0.17, 0.335, 0.505);
        const recoil = MotionTrack.weight(t, 0.63, 0.7, 0.78, 0.9);
        if (id !== 'round') path.lerp(source, (hook ? 0.55 : 0.24) * load + (hook ? 0.16 : 0.18) * recoil);
        ankle.copy(hip).add(path);
        if (id === 'tornado') {
            ankle.x += 0.09 * MotionTrack.weight(t, 0.645, 0.74, 0.81, 0.91);
            const snap = MotionTrack.weight(t, 0.43, 0.535, 0.64, 0.71);
            ankle.y += (a.point.y - 1.4) * 0.25 * snap;
            ankle.z -= side * 0.055 * snap;
            ankle.z +=
                side *
                (1 - ease(Math.hypot(a.point.x - root.x, a.point.z - root.z), 1, 1.3)) *
                0.14 *
                MotionTrack.weight(t, 0.435, 0.495, 0.535, 0.61);
            const whip = MotionTrack.weight(t, 0.44, 0.505, 0.575, 0.64);
            const delta = ankle.clone().sub(hip);
            ankle.addScaledVector(delta, 0.5 * whip * Math.max(0, 0.94 / Math.max(1e-6, delta.length()) - 1));
        }
        if (hook) {
            const extend = MotionTrack.weight(t, 0.42, 0.49, 0.56, 0.63);
            ankle.z -= side * 0.23 * extend;
            ankle.x += 0.12 * extend;
        }
    }

    static apply(a, parts, pose, root) {
        const { rotations: q, weight: w } = pose;
        const side = a.side,
            t = a.phase,
            base = parts[0].center;
        // Bring the face back to target while the torso completes the turn.
        const focus = MotionTrack.weight(t, 0.31, 0.52, 0.68, 0.87);
        parts[0].rotation.slerp(q[0], 0.52 * w);
        const torso = parts[1].rotation.slerp(q[1], 0.82 * w);
        const neck = TurnPose.place(parts[1], base, torso);
        const head = q[2].clone().slerp(new Quaternion(), focus * 0.92);
        TurnPose.place(parts[2], neck, parts[2].rotation.slerp(head, w));
        for (const sign of [1, -1]) {
            const offset = sign === side ? 0 : 3;
            let anchor = new Vector3(0, -0.05, sign * 0.19).applyQuaternion(torso).add(neck);
            for (let j = 0; j < 3; j++) {
                const limb = parts[(sign === 1 ? 9 : 12) + j];
                anchor = TurnPose.place(limb, anchor, limb.rotation.slerp(q[9 + offset + j], 0.85 * w));
            }
            const n = sign === 1 ? 3 : 6;
            const hip = new Vector3(0, 0, 0.1 * sign).applyQuaternion(parts[0].rotation).add(base);
            const thigh = parts[n],
                shin = parts[n + 1],
                foot = parts[n + 2];
            const ankle = foot.center.clone().addScaledVector(direction(foot.rotation), -0.09);
            const pole = direction(thigh.rotation).sub(direction(shin.rotation));
            const reference = direction(q[3 + offset]).sub(direction(q[4 + offset]));
            if (sign === side) {
                TurnPose.strike(a, root, pose, hip, ankle, foot);
                pole.lerp(reference, 0.67 * w);
            } else {
                pole.lerp(reference, 0.24 * w);
                foot.rotation.slerp(q[8], 0.32 * w);
            }
            const ik = solveTwoBone(hip, ankle, pole, 0.47);
            const knee = new Vector3().copy(ik.joint),
                end = new Vector3().copy(ik.end);
            TurnPose.place(thigh, hip, new Quaternion().setFromUnitVectors(up, knee.clone().sub(hip).normalize()));
            TurnPose.place(shin, knee, new Quaternion().setFromUnitVectors(up, end.clone().sub(knee).normalize()));
            TurnPose.place(foot, end, foot.rotation);
        }
    }
}
