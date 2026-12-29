import { MathUtils, Quaternion, Vector3 } from 'three';
import { KICK_CURVES } from './kick-curves.js';

import { HEIGHT } from '../rig.js';
const { smoothstep: ease, lerp: mix, clamp } = MathUtils;
const TAU = 2 * Math.PI;
const spin = new Set(['tornado', 'hook']);
const airborne = new Set(['narae', 'tornado']);

// A single take-off from the mat, timed to reach the captured hip rise before contact.
export function takeoff(a, gravity, root) {
    if (!a || a.air || !airborne.has(a.technique) || a.phase < 0.1 || a.phase >= 0.24) return 0;
    const rise = KICK_CURVES[a.technique][9][9] * 0.001;
    const range = Math.hypot(a.point.x - root.x, a.point.z - root.z);
    const forward = ease(range, 0.85, 1);
    const high = ease(a.point.y, 1.05, 1.65);
    return Math.sqrt(2 * gravity * (rise + 0.12)) * (1 - forward * (0.48 - 0.18 * high));
}

// The same phase drives the policy, contact gate, and captured performance.
// Keep rotations unwrapped through a full spin. Weight only the residual yaw
// when returning to guard, so recovery never winds backwards by a full turn.
export function shapeChannels(a, c, root) {
    const id = a.technique,
        curve = KICK_CURVES[id === 'pair' ? 'round' : id];
    const t = a.phase,
        k = a.clip.contact;
    const u = t / k;
    const sample = t < k ? 12 * u : 12 + (12 * (t - k)) / (1 - k);
    const i = Math.min(23, Math.floor(sample));
    const val = (j) => mix(curve[i][j], curve[i + 1][j], sample - i) * 0.001;
    const blend = ease(t, 0, 0.18) * (1 - ease(t, 0.76, 1));
    const finish = spin.has(id) ? Math.sign(curve[24][0]) * TAU : 0;
    const end = t > 0.72 ? finish : 0;
    const yaw = mix(c[4] + end, val(0), blend * (spin.has(id) || id === 'back' ? 1 : 0.64));
    c[4] = yaw;
    const range = Math.hypot(a.point.x - root.x, a.point.z - root.z);
    const high = clamp((a.point.y - root.y - 1.05) / 0.6, 0, 1);
    c[3] = mix(c[3], clamp(val(1) + 0.15 * (high - 0.5), -0.15, 0.83), 0.65 * blend);
    c[5] = mix(c[5], yaw, blend);
    if (id === 'back' || id === 'hook') c[6] = mix(c[6], id === 'back' ? 2.55 : 1.8, blend);
    return {
        id,
        u,
        blend,
        yaw,
        range,
        high,
        targetY: a.point.y - root.y,
        x: val(2),
        y: val(3),
        z: val(4),
        sx: val(5),
        sz: val(7),
        lift: val(8),
    };
}

export function shapeAnkle(a, ankle, attack, m) {
    const { id, u, blend, range, high } = m;
    if (!attack) {
        if (airborne.has(id)) {
            const lift = clamp(m.lift - 0.13, 0, 1) * blend;
            ankle.y += lift * 0.86;
            ankle.x = mix(ankle.x, m.sx, Math.min(1, lift * 1.65));
            ankle.z = mix(ankle.z, a.side * m.sz, lift);
        }
        return;
    }
    // Keep the dynamic target solver in charge of the contact and near-range tuck.
    const approach = ease(u, 0.59, 0.93) * (1 - ease(u, 1.03, 1.28));
    const style = blend * (1 - approach) * 0.8;
    ankle.x = mix(ankle.x, m.x * clamp(range / 0.95, 0.55, 1.07), style);
    ankle.y = mix(ankle.y, HEIGHT + m.y + (high - 0.5) * 0.25 * ease(u, 0.45, 0.85), style);
    ankle.z = mix(ankle.z, a.side * m.z, style);
    if (id === 'hook' || id === 'sidehook') {
        const sweep = ease(u, 0.25, 0.71) - ease(u, 0.76, 0.99);
        const curl = ease(u, 1, 1.17) - ease(u, 1.23, 1.56);
        ankle.z += a.side * (0.36 * curl - 0.25 * sweep);
        ankle.x -= 0.18 * curl;
    }
    if (id === 'axe') {
        const fall = ease(u, 0.62, 0.89) * (1 - ease(u, 1.02, 1.23));
        ankle.y += 0.18 * (ease(u, 0.38, 0.66) - ease(u, 0.68, 0.87));
        ankle.x += 0.45 * fall;
        ankle.y -= (0.15 + 0.46 * clamp((1.29 - m.targetY) / 0.29, 0, 1)) * fall;
    }
    if (airborne.has(id)) {
        const thrust = ease(u, 0.57, 0.89) * (1 - ease(u, 1.03, 1.25));
        ankle.x += 0.12 * thrust - 0.13 * (ease(u, 0.45, 0.67) - ease(u, 0.68, 0.92));
        ankle.y = mix(ankle.y + 0.1 * thrust, clamp(m.targetY - 0.05, 0.35, 1.92), 0.82 * thrust);
        ankle.z *= 1 - 0.83 * thrust;
    }
    if (id === 'sidehook' || id === 'back') ankle.y += 0.26 * high * approach;
    if (id === 'short' || id === 'double') ankle.y += 0.2 * ease(high, 0.5, 1) * approach;
    if (id === 'pair') ankle.z += a.side * 0.18 * (ease(u, 0.12, 0.48) - ease(u, 0.52, 0.82));
    if (id === 'double') ankle.x -= 0.23 * (ease(u, 0.46, 0.68) - ease(u, 0.68, 0.9));
}

export function shapePose(a, parts, m) {
    const { id, blend, yaw } = m;
    // The stock guard only follows 72% of hip yaw. Complete the turn around the spine.
    const up = new Vector3(0, 1, 0).applyQuaternion(parts[1].rotation);
    const q = new Quaternion().setFromAxisAngle(up, a.side * 0.28 * yaw);
    parts[1].rotation.premultiply(q);
    for (let i = 9; i < parts.length; i++) {
        parts[i].center.sub(parts[1].center).applyQuaternion(q).add(parts[1].center);
        parts[i].rotation.premultiply(q);
    }
    const look = spin.has(id) || id === 'back' ? 0.56 : 0.2;
    parts[2].rotation.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a.side * yaw * look * blend));
}
