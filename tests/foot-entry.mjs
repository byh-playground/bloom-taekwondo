import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY } from '../src/judo/simulation/world.js';
import { dragPlacement, placementAt, updateEntry, liftEntry } from '../src/judo/simulation/foot-aim.js';
await READY;

const step = () => new Vector3(1.85, 0, 0);
function approach(ticks) {
    const m = new JudoMatch();
    for (let i = 0; i < ticks; i++) m.step({ move: step() });
    const forward = m.opponent.root.clone().sub(m.player.root).normalize();
    const raw = m.player.root.clone().addScaledVector(forward, 0.28);
    return { m, forward, raw };
}

// Read the real foot relative to the two shin colliders, not the cursor.
for (const start of [95, 110]) {
    const { m, raw } = approach(start);
    const placement = placementAt(m, raw, 'right');
    let inside = 0;
    for (let i = 0; i < 42; i++) {
        updateEntry(m, placement);
        m.step({ move: step(), aim: { right: placement.point }, entry: placement.entry });
        const foot = new Vector3().copy(m.player.footPosition('right'));
        const [a, b] = [4, 7].map((index) => new Vector3().copy(m.opponent.bodies[index].translation()).setY(foot.y));
        const span = b.clone().sub(a);
        const t = foot.clone().sub(a).dot(span) / span.lengthSq();
        if (t > 0.15 && t < 0.85 && foot.y > 0.1 && foot.y < 0.35 && foot.distanceTo(a.lerp(b, t)) < 0.12) inside++;
    }
    console.log('ticks inside the shins', start, inside);
    assert.ok(inside >= 6);
    const lift = liftEntry(m, placement.entry);
    assert.ok(lift);
    m.step({ move: step(), kick: 'right', entry: lift });
    let high = 0;
    for (let i = 0; i < 36; i++) {
        m.step({ move: step() });
        high = Math.max(high, m.player.footPosition('right').y);
    }
    console.log('lift', high);
    assert.ok(high > 0.4);
}

// Same moving opponent and initial leg placement. Compare the ankle
// relative to its own pelvis while holding, dragging and missing.
function pull(guide, drag) {
    const { m, forward, raw } = approach(75);
    const placement = guide ? placementAt(m, raw, 'right') : { point: raw.clone() };
    const ankle = () => new Vector3().copy(m.opponent.footPosition('right')).sub(m.opponent.root);
    let initial,
        travel = 0,
        contacts = 0;
    for (let i = -30; i < 30; i++) {
        if (i === 0) initial = ankle();
        if (drag && i >= 0 && i % 2 === 0) {
            const next = raw.clone().addScaledVector(forward, -0.4 * Math.min(1, i / 20));
            if (guide) dragPlacement(placement, next);
            else placement.point.copy(next);
        }
        if (guide) updateEntry(m, placement);
        m.step({ move: step(), aim: { right: placement.point }, entry: placement.entry });
        if (i < 0) continue;
        travel = Math.max(travel, initial.clone().sub(ankle()).dot(forward));
        if (
            [4, 5].some((a) =>
                [4, 5].some((b) =>
                    m.player.bodies[a].collider(0).contactCollider(m.opponent.bodies[b].collider(0), 0.004),
                ),
            )
        )
            contacts++;
    }
    return { travel, contacts };
}
const drawn = pull(true, true),
    held = pull(true, false),
    flat = pull(false, true);
console.log('ankle travel', drawn, held, flat);
assert.ok(drawn.contacts > flat.contacts && drawn.travel > held.travel + 0.05 && drawn.travel > flat.travel);
{
    const { m, raw } = approach(95);
    const a = placementAt(m, raw, 'right'),
        b = placementAt(m, raw, 'right');
    const start = a.point.clone();
    for (let i = 1; i <= 5; i++) dragPlacement(a, raw.clone().add(new Vector3(-0.04 * i, 0, 0)));
    dragPlacement(b, raw.clone().add(new Vector3(-0.2, 0, 0)));
    updateEntry(m, a);
    assert.deepEqual(a.point, b.point);
    assert.ok(Math.abs(a.point.distanceTo(start) - 0.2) < 1e-6);
    assert.equal(placementAt(m, raw.clone().setY(0.7), 'right').entry, null);
    assert.equal(placementAt(m, raw.clone().add(new Vector3(0, 0, 1)), 'left').entry, null);
    m.reset();
    assert.equal(liftEntry(m, a.entry), null);
}
