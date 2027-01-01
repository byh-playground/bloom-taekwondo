import { Vector3, MathUtils } from 'three';

// Find the opening at the height of the instep. Feet can point sideways,
// so use the shin segments instead of the centres of the toes.
function shin(athlete, index, height) {
    const body = athlete.bodies[index];
    const point = new Vector3().copy(body.translation());
    const axis = new Vector3(0, 1, 0).applyQuaternion(body.rotation());
    const span = Math.abs(axis.y) < 0.001 ? 0 : MathUtils.clamp((height - point.y) / axis.y, -0.235, 0.235);
    return point.addScaledVector(axis, span).setY(height);
}
function opening(opponent, height = 0.23) {
    return shin(opponent, 4, height).lerp(shin(opponent, 7, height), 0.5);
}

function entryWeight(player, opponent, point) {
    if (!opponent.upright() || !player.upright()) return 0;
    const gap = opening(opponent).setY(0);
    const flat = point.clone().setY(0);
    const distance = Math.min(flat.distanceTo(gap), flat.distanceTo(opponent.root));
    const near = 1 - MathUtils.smoothstep(player.root.distanceTo(opponent.root), 0.56, 0.8);
    const low = 1 - MathUtils.smoothstep(point.y, 0.24, 0.5);
    return near * low * (1 - MathUtils.smoothstep(distance, 0.15, 0.33));
}

function toeDirection(player, opponent) {
    const span = shin(opponent, 7, 0.23).sub(shin(opponent, 4, 0.23));
    const normal = new Vector3(-span.z, 0, span.x).normalize();
    if (normal.dot(opponent.root.clone().sub(player.root)) < 0) normal.negate();
    return normal;
}

export function liftEntry(match, entry) {
    if (!entry || !match.opponent.upright() || match.player.root.distanceTo(match.opponent.root) >= 0.8) return null;
    return { ...entry, through: opening(match.opponent, 0.45) };
}

export function placementAt(match, point, side) {
    const { player, opponent } = match;
    const weight = entryWeight(player, opponent, point);
    const entry = weight ? { side, weight, toe: toeDirection(player, opponent) } : null;
    const forward = opponent.root.clone().sub(player.root).normalize();
    const placement = { side, point: point.clone(), raw: point, start: match.time, forward, entry };
    updateEntry(match, placement);
    return placement;
}

// Sample the moving opening for one reach only. A later drag moves the
// placed foot in world space, with no constraint to the other athlete.
export function updateEntry(match, placement) {
    const { raw, entry, point, start } = placement;
    if (!entry || placement.drag || match.time - start >= 0.2) return;
    const gap = opening(match.opponent, Math.max(0.23, raw.y));
    // Put the ankle through the opening, rather than just the toe.
    gap.addScaledVector(placement.forward, 0.09);
    point.copy(raw).lerp(gap, entry.weight);
}

// Hand off to manual control at the first drag. Measure from one fixed
// origin so a swipe works the same at any pointer event rate.
export function dragPlacement(placement, raw) {
    const { point, entry } = placement;
    placement.drag ??= { start: point.clone(), weight: entry.weight };
    const delta = raw.clone().sub(placement.raw);
    point.copy(placement.drag.start).add(delta);
    entry.weight = placement.drag.weight * (1 - MathUtils.smoothstep(delta.length(), 0.04, 0.26));
}

const shinIndex = { left: 7, right: 4 };

// Choose once, before the feet start crossing. Use the grounded leg as
// support when both paths are about as long.
export function startHook(match, targetSide, inside = false) {
    const { player, opponent } = match;
    const ankle = shin(opponent, shinIndex[targetSide], 0.12);
    const forward = opponent.root.clone().sub(player.root).normalize();
    const outside = new Vector3(-forward.z, 0, forward.x);
    if (outside.dot(ankle.clone().sub(opponent.root)) < 0) outside.negate();
    const cost = (side) => {
        const foot = player.footPosition(side);
        return (
            Math.hypot(foot.x - ankle.x, foot.z - ankle.z) -
            Math.min(foot.y, 0.2) -
            (inside ? -0.15 : 0.4) * outside.dot(new Vector3().copy(foot).sub(player.root))
        );
    };
    const side = cost('left') < cost('right') ? 'left' : 'right';
    return {
        side,
        targetSide,
        inside,
        forward,
        outside,
        ankle,
        start: match.time,
        fired: false,
        approach: match.gripped ? MathUtils.clamp((ankle.distanceTo(player.root) - 0.72) * 0.55, 0, 0.23) : 0,
    };
}

function touchesLeg(match, side, targetSide) {
    const sole = match.player.bodies[shinIndex[side] + 1].collider(0);
    const shin = shinIndex[targetSide];
    return [shin, shin + 1].some((i) => !!sole.contactCollider(match.opponent.bodies[i].collider(0), 0.005));
}

export function hookCommand(match, hook, drag) {
    const { side, targetSide, forward, outside, ankle, inside } = hook;
    const contact = touchesLeg(match, side, targetSide);
    const result = { aim: {}, entry: null, kick: null, hook: true, contact };
    if (hook.fired) return result;
    // Take a short diagonal step around the selected leg, never through it.
    // Stop tracking after entry so a retreat or sidestep can escape the sweep.
    const age = match.time - hook.start - hook.approach;
    if (age < (inside || hook.pivot ? 0.4 : 0.65)) ankle.copy(shin(match.opponent, shinIndex[targetSide], 0.12));
    const offset = ankle.clone().sub(match.player.root).setY(0);
    if (match.gripped && age < 0.4 && offset.length() > 0.35) {
        if (!inside) offset.addScaledVector(outside, 0.4);
        result.step = offset.setLength(MathUtils.clamp((offset.length() - 0.35) * 7, 0, 1.6));
    }
    if (age < 0) return result;
    // Clear the near side before rotating the toes inward. A quick drag
    // already in progress blends in as the foot curls around the ankle.
    const close = MathUtils.smoothstep(age, 0.17, 0.34);
    const sweep = MathUtils.smoothstep(age, 0.21, 0.36);
    const toe = forward
        .clone()
        .addScaledVector(outside, (inside ? 2 : -2) * close)
        .normalize();
    result.entry = { side, weight: 1, toe };
    // Both feet can still turn into a high thigh sweep. On a low
    // entry the path must clear the correct side of the defender's shin.
    const aim = ankle.clone();
    if (hook.pivot) {
        aim.addScaledVector(forward, 0.22 - 0.1 * close)
            .addScaledVector(outside, 0.19 - 0.2 * close)
            .addScaledVector(drag, sweep)
            .setY(0.17 - 0.07 * close + Math.min(0.22, drag.y) * sweep);
    } else if (inside) {
        aim.copy(opening(match.opponent, 0.13))
            .lerp(ankle, close)
            .addScaledVector(forward, 0.12)
            .addScaledVector(outside, 0.06 * close)
            .addScaledVector(drag, sweep)
            .setY(0.18 - 0.08 * close + Math.min(0.22, drag.y) * sweep);
    } else {
        const arc = MathUtils.smoothstep(age, 0.13, 0.31),
            wrap = MathUtils.smoothstep(age, 0.26, 0.47);
        aim.addScaledVector(forward, -0.23 + 0.4 * arc)
            .addScaledVector(outside, 0.37 - 0.39 * wrap)
            .addScaledVector(drag, wrap)
            .setY(0.19 - 0.1 * wrap + Math.min(0.22, drag.y) * wrap);
    }
    result.aim[side] = aim;
    result.reap = { side, targetSide, inside, forward, outside, drag, age, start: hook.start, contact };
    if (drag.y >= 0.3 && age >= 0.21) {
        hook.fired = true;
        result.kick = side;
        result.aim = {};
        result.entry = liftEntry(match, result.entry);
    }
    return result;
}
