const clamp = (t) => Math.min(1, Math.max(0, t));
const ease = (t) => t * t * (3 - 2 * t);

// Use the velocity of the whole body at takeoff. A push, a sideways shuffle
// or a fresh direction press alone cannot create a running kick.
export function beginStride(action, forward, velocity, gait) {
    const approach = Math.min(velocity.dot(forward), gait.dot(forward));
    const aligned = gait.dot(velocity) / Math.max(0.01, velocity.length());
    // Blend from a jog into a full stride, leaving space for the kicking leg.
    const strength =
        clamp((aligned - 1.75) / 0.7) * clamp((approach - 0.65) / 1.1) * clamp((action.aimRange - 1.25) / 0.4);
    if (strength > 0) action.run = { x: forward.x * approach, z: forward.z * approach, strength };
}

// Keep the original line, even if the target moves. The ordinary ground
// traction limit still applies. Reversing input brakes for the rest of the kick.
export function carryStride(action, want) {
    const run = action.run;
    if (run.x * want.x + run.z * want.z < -0.25) run.braking = true;
    if (run.braking || action.hit) return;
    const phase = action.phase / action.clip.contact;
    const carry = run.strength * (1 - ease(clamp((phase - 0.26) / 0.69)));
    if (carry > 0) {
        want.x += (run.x - want.x) * carry;
        want.z += (run.z - want.z) * carry;
    }
}

// Step forward during chamber, then let the hip pass the supporting ankle.
// This only moves the IK goal. Floor contact is resolved by the rigid bodies.
export function plantFoot(action, ankle) {
    const phase = action.phase / action.clip.contact;
    const plant = 0.41;
    const step = clamp(phase / plant);
    const settle = clamp((phase - plant) / 0.5);
    ankle.x += action.run.strength * 0.34 * (ease(step) - ease(settle));
    ankle.y += action.run.strength * 0.15 * Math.sin(Math.PI * step);
}
