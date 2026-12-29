import { MathUtils, Quaternion, Vector3 } from 'three';
import { MotionTrack } from '../../sdk/motion-matching.js';
import { KICK_CURVES } from './kick-curves.js';

import { HEIGHT } from '../rig.js';
const { smoothstep: ease, lerp: mix, clamp } = MathUtils;
const tracks = new Map(Object.entries(KICK_CURVES).map(([id, rows]) => [id, new MotionTrack(rows)]));
const spin = new Set(['tornado', 'hook']);
const jumpingThrust = new Set(['narae', 'tornado']);

// Launch is clip phase, preparation and recovery are seconds, rise is in metres.
const jumps = {
    tornado: { launch: 0.23, preparation: 0.31, rise: 0.37, recovery: 0.21 },
    hook: { launch: 0.26, preparation: 0.32, rise: 0.26, recovery: 0.22 },
    narae: { launch: 0.18, preparation: 0.21, rise: 0.32, recovery: 0.18 },
};

class KickMotion {
    static flight(id, gravity) {
        const beat = jumps[id];
        if (!beat) return null;
        const { launch, preparation, rise, recovery } = beat;
        const speed = Math.sqrt(2 * gravity * rise);
        const seconds = (2 * speed) / gravity;
        // Aim slightly past the apex. Collision and landing are still physical events.
        return {
            launch,
            preparation,
            speed,
            toStrike: seconds * 0.62,
            toLand: seconds * 0.38,
            recovery,
            duration: preparation + seconds + recovery,
        };
    }

    static takeoff(a) {
        if (!a?.flight || a.air || a.phase < a.flight.launch || a.phase >= a.flight.launch + 0.1) return 0;
        return a.flight.speed;
    }

    // The same phase drives the policy, contact gate, and captured performance.
    // Keep rotations unwrapped through a full spin. Weight only the residual yaw
    // when returning to guard, so recovery never winds backwards by a full turn.
    static shapeChannels(a, c, root) {
        const id = a.technique;
        const track = tracks.get(id === 'pair' ? 'round' : id);
        const t = a.phase;
        const sample = track.sample(t, a.clip.contact);
        const blend = MotionTrack.weight(t, 0, 0.18, 0.76, 1);
        const yaw = track.blendYaw(
            t,
            c[4],
            sample.yaw,
            blend * (spin.has(id) || id === 'back' ? 1 : 0.64),
            spin.has(id) ? 0.72 : 1,
        );
        c[4] = yaw;
        const range = Math.hypot(a.point.x - root.x, a.point.z - root.z);
        const high = clamp((a.point.y - root.y - 1.05) / 0.6, 0, 1);
        c[3] = mix(c[3], clamp(sample.lean + 0.15 * (high - 0.5), -0.15, 0.83), 0.65 * blend);
        c[5] = mix(c[5], yaw, blend);
        if (id === 'back' || id === 'hook') c[6] = mix(c[6], id === 'back' ? 2.55 : 1.8, blend);
        return {
            id,
            u: sample.progress,
            blend,
            yaw,
            range,
            high,
            targetY: a.point.y - root.y,
            x: sample.x,
            y: sample.y,
            z: sample.z,
            sx: sample.supportX,
            sz: sample.supportZ,
            lift: sample.supportHeight,
        };
    }

    // Learned in the fighter's target frame. Keep the aim solver's contact point.
    static chamber(a, channels, model) {
        if (!a) return null;
        const id = a.technique ?? a.clip.id;
        const fit = model[id];
        if (!fit) return null;
        const u = a.phase / a.clip.contact;
        const weight = MotionTrack.weight(u, 0.28, 0.64, 1.03, 1.36);
        channels[6] = mix(channels[6], fit.pole, weight);
        if (id === 'short' || id === 'double' || id === 'sidehook') {
            const turn = id === 'sidehook' ? 1.16 : 1.48;
            channels[4] = mix(channels[4], turn, weight);
            channels[5] = mix(channels[5], turn + 0.45, weight);
        }
        return { ...fit, weight: MotionTrack.weight(u, 0.24, 0.62, 0.71, 0.96) };
    }

    // Follow a tilted ellipse in the target frame. Leave the contact window
    // to the aim solver so the arc scales with reach without steering a miss.
    static orbit(a, ankle, root, fit) {
        const t = a.phase,
            hit = a.clip.contact - (fit.sweep < 0 ? 0.02 : 0);
        const returning = t > hit;
        const progress = returning ? (t - hit) / (1 - hit) : (t - 0.12) / (hit - 0.12);
        const angle =
            Math.PI *
            (returning ? 0.21 + 0.79 * progress + (fit.sweep < 0 ? 0.09 * (1 - progress) : 0) : -1 + 1.36 * progress);
        const radius = clamp(Math.hypot(a.point.x - root.x, a.point.z - root.z) * 0.61, 0.38, 0.54);
        const height = clamp(a.point.y - root.y, 0.65, 1.72);
        const weight = returning
            ? MotionTrack.weight(t, hit, fit.sweep < 0 ? 0.66 : 0.691, 0.87, 0.97) * fit.returnArc
            : MotionTrack.weight(t, 0.13, 0.31, 0.4, 0.525) * fit.attackArc;
        const x =
            radius * (0.47 + Math.sin(angle)) - (returning && a.technique !== 'round' ? 0.14 * ease(t, hit, 0.82) : 0);
        const y = 0.08 + (height - 0.08) * (1 + Math.cos(angle)) * 0.51;
        const z = Math.sign(fit.sweep) * a.side * (0.14 + 0.64 * Math.cos(angle) - 0.24 * Math.sin(angle));
        ankle.x = mix(ankle.x, x, weight);
        ankle.y = mix(ankle.y, y, weight);
        ankle.z = mix(ankle.z, z, weight);
        if (!returning) ankle.y += fit.attackArc * 0.22 * MotionTrack.weight(t, 0.365, 0.46, 0.49, 0.585);
    }

    static shapeAnkle(a, ankle, attack, m) {
        const { id, u, blend, range, high } = m;
        if (!attack) {
            if (jumpingThrust.has(id) && a.air) {
                const lift = clamp(m.lift - 0.13, 0, 1) * blend;
                ankle.y += lift * 0.86;
                ankle.x = mix(ankle.x, m.sx, Math.min(1, lift * 1.65));
                ankle.z = mix(ankle.z, a.side * m.sz, lift);
            }
            return;
        }
        // Keep the dynamic target solver in charge of the contact and near-range tuck.
        const approach = MotionTrack.weight(u, 0.59, 0.93, 1.03, 1.28);
        const style = blend * (1 - approach) * 0.8;
        MotionTrack.warpReach(
            ankle,
            m,
            style,
            clamp(range / 0.95, 0.55, 1.07),
            HEIGHT + m.y + (high - 0.5) * 0.25 * ease(u, 0.45, 0.85),
            a.side,
        );
        if (id === 'hook' || id === 'sidehook') {
            const sweep = ease(u, 0.25, 0.71) - ease(u, 0.76, 0.99);
            const curl = ease(u, 1, 1.17) - ease(u, 1.23, 1.56);
            ankle.z += a.side * (0.36 * curl - 0.25 * sweep);
            ankle.x -= 0.18 * curl;
        }
        if (id === 'axe') {
            const fall = MotionTrack.weight(u, 0.62, 0.89, 1.02, 1.23);
            ankle.y += 0.18 * (ease(u, 0.38, 0.66) - ease(u, 0.68, 0.87));
            ankle.x += 0.45 * fall;
            ankle.y -= (0.15 + 0.46 * clamp((1.29 - m.targetY) / 0.29, 0, 1)) * fall;
        }
        if (jumpingThrust.has(id)) {
            const thrust = MotionTrack.weight(u, 0.57, 0.89, 1.03, 1.25);
            ankle.x += (id === 'narae' ? 0.29 : 0.12) * thrust - 0.13 * (ease(u, 0.45, 0.67) - ease(u, 0.68, 0.92));
            ankle.y = mix(ankle.y + 0.1 * thrust, clamp(m.targetY - 0.05, 0.35, 1.92), 0.82 * thrust);
            ankle.z *= 1 - 0.83 * thrust;
        }
        if (id === 'sidehook' || id === 'back') ankle.y += 0.26 * high * approach;
        if (id === 'short' || id === 'double') ankle.y += 0.2 * ease(high, 0.5, 1) * approach;
        if (id === 'pair') ankle.z += a.side * 0.18 * (ease(u, 0.12, 0.48) - ease(u, 0.52, 0.82));
        if (id === 'double') ankle.x -= 0.23 * (ease(u, 0.46, 0.68) - ease(u, 0.68, 0.9));
    }

    static shapePose(a, parts, m) {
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
        parts[2].rotation.premultiply(
            new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a.side * yaw * look * blend),
        );
    }
}
export const { flight, orbit, chamber, takeoff, shapeChannels, shapeAnkle, shapePose } = KickMotion;
