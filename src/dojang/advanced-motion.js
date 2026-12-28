import { MathUtils, Quaternion, Vector3 } from 'three';

const { smoothstep: ease, lerp } = MathUtils;
const envelope = (t, a, b, c, d) => ease(t, a, b) - ease(t, c, d);

// The learned clip still supplies reach, height and the return to guard.
// Turn the hip and supporting foot before solving the two legs, not afterwards.
export function shapeChannels(action, channels) {
    if (!action?.technique) return;
    const { technique, phase, clip } = action;
    const u = phase / clip.contact;
    const drive = envelope(u, 0.1, 0.8, 1.07, 1 / clip.contact);
    if (technique === 'back' || technique === 'hook') {
        const hook = technique === 'hook';
        channels[3] = lerp(channels[3], hook ? 0.39 : 0.56, drive);
        channels[4] = lerp(channels[4], hook ? 2.65 : 2.8, drive);
        channels[5] = lerp(channels[5], 2.9, drive);
        channels[6] = lerp(channels[6], hook ? 1.8 : 2.55, drive);
        channels[7] = lerp(channels[7], 0.18, drive);
    } else if (technique === 'double') {
        channels[4] += 0.4 * drive;
        channels[5] += 0.3 * drive;
    } else if (technique === 'narae') {
        channels[3] -= 0.14 * drive;
        channels[4] += 0.3 * drive;
        channels[8] -= 0.7 * envelope(u, 0.05, 0.4, 0.6, 1);
    }
}

export function shapeAnkle(action, ankle, attack) {
    if (!action?.technique) return;
    const { technique, side, phase, clip } = action;
    const u = phase / clip.contact;
    const chamber = envelope(u, 0.06, 0.45, 0.62, 0.96);
    if (!attack) {
        if (technique === 'narae') ankle.y += 0.13 * envelope(u, 0.05, 0.27, 0.34, 0.68);
        return;
    }
    switch (technique) {
        case 'double':
            // A wider second roundhouse, then follow through across the midline.
            ankle.z += side * (0.2 * chamber - 0.22 * envelope(u, 0.98, 1.15, 1.22, 1.53));
            ankle.y += 0.08 * chamber;
            break;
        case 'narae':
            // Fold the switching leg under the hip before snapping it out.
            ankle.x += 0.19 * chamber;
            ankle.z *= 1 - 0.55 * chamber;
            ankle.y += 0.22 * chamber;
            break;
        case 'back':
            // Draw the heel under the seat, then drive straight down the target line.
            ankle.z = lerp(ankle.z, -side * 0.09, chamber);
            ankle.x -= 0.16 * chamber;
            ankle.y -= 0.1 * chamber;
            break;
        case 'hook': {
            // Unlike the roundhouse, the heel comes from the far side of the target.
            const sweep = envelope(u, 0.15, 0.68, 0.78, 1);
            const curl = envelope(u, 1, 1.15, 1.25, 1.56);
            ankle.z = lerp(ankle.z, -side * 0.42, sweep);
            ankle.z = lerp(ankle.z, side * 0.5, curl);
            ankle.x += 0.22 * sweep - 0.28 * curl;
            ankle.y += 0.1 * chamber;
            break;
        }
    }
}

// Guard blending mixes in a forward-facing upper body. Restore the over-shoulder
// turn around the local spine, leaving the world-space foot goal and yaw alone.
export function shapePose(action, parts) {
    if (action?.technique !== 'back' && action?.technique !== 'hook') return;
    const { phase, side, clip } = action;
    const turn = side * envelope(phase, 0.03, clip.contact * 0.75, clip.contact + 0.03, 1);
    const up = new Vector3(0, 1, 0).applyQuaternion(parts[1].rotation);
    const q = new Quaternion().setFromAxisAngle(up, turn * 1.05);
    parts[1].rotation.premultiply(q);
    parts[2].rotation.premultiply(q);
    // Carry both shoulders and gloves around the same axis as the chest.
    for (let i = 9; i < parts.length; i++) {
        parts[i].center.sub(parts[1].center).applyQuaternion(q).add(parts[1].center);
        parts[i].rotation.premultiply(q);
    }
}
