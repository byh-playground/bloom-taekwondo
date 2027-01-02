import { Vector3 as V, Quaternion } from 'three';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Game tuning in metres and seconds. A deeper pass through a thicker
// capsule needs more edge speed. None of the three gates can be skipped.
export const MIN_EDGE_SPEED = 5.5;
export function canSever({ speed, alignment, incidence, depth, radius, runup }) {
    return (
        (runup === undefined || runup >= 0.94) &&
        speed >= MIN_EDGE_SPEED &&
        alignment >= 0.68 &&
        incidence >= 0.42 &&
        depth >= radius * 0.64 &&
        (speed * alignment * incidence * depth) / radius >= 4.2 + radius * 13
    );
}

// Shortest line from a finite blade to the local Y axis of a capsule.
// Include both rounded ends and both ends of the blade.
function closest(start, end, h) {
    const d = end.clone().sub(start);
    const flat = d.x * d.x + d.z * d.z;
    let t = flat > 1e-12 ? clamp(-(start.x * d.x + start.z * d.z) / flat, 0, 1) : 0;
    const y = start.y + t * d.y;
    if (Math.abs(y) > h) t = clamp((d.y * Math.sign(y) * h - start.dot(d)) / Math.max(1e-12, d.lengthSq()), 0, 1);
    const p = start.clone().addScaledVector(d, t);
    const normal = p.clone();
    normal.y -= clamp(p.y, -h, h);
    return { p, t, normal, distance: normal.length() };
}

export class EdgeSweep {
    previous = [];
    contacts = [];
    best = null;
    constructor(guard, length, hz) {
        this.guard = guard;
        this.length = length;
        this.hz = hz;
    }
    accepts(hit) {
        return canSever(hit);
    }
    sample(blade, active, injury = null, bodies = blade.foe.bodies) {
        const dir = blade.direction(),
            hand = new V().copy(blade.body.translation());
        const start = hand.clone().addScaledVector(dir, this.guard),
            end = hand.addScaledVector(dir, this.length);
        const attack = blade.attack;
        const flatNormal = attack.center.clone().cross(attack.axis).normalize();
        for (const [part, body] of bodies.entries()) {
            const collider = body.collider(0);
            if (!body.isEnabled() || !collider.isEnabled()) continue;
            const center = new V().copy(collider.translation()),
                q = new Quaternion().copy(collider.rotation()),
                inv = q.clone().invert();
            const a = start.clone().sub(center).applyQuaternion(inv),
                b = end.clone().sub(center).applyQuaternion(inv);
            const last = this.previous[part];
            this.previous[part] = { a, b };
            if (!last || !active) continue;
            const radius = collider.radius(),
                height = collider.halfHeight();
            const da = a.clone().sub(last.a),
                db = b.clone().sub(last.b);
            const steps = clamp(Math.ceil(Math.max(da.length(), db.length()) / (radius * 0.28)), 1, 32);
            let trace = this.contacts[part];
            for (let step = 1; step <= steps; step++) {
                const left = last.a.clone().lerp(a, step / steps),
                    right = last.b.clone().lerp(b, step / steps);
                const { p, t, normal, distance } = closest(left, right, height);
                if (distance >= radius) {
                    trace = null;
                    continue;
                }
                if (!trace) {
                    // Use the velocity of the same material point in the
                    // moving target's frame, not tip speed or pointer speed.
                    const velocity = da.clone().lerp(db, t).multiplyScalar(this.hz);
                    const speed = velocity.length(),
                        travel = velocity.normalize();
                    const incidence = Math.max(0, -travel.dot(normal.normalize()));
                    const contactNormal = normal.clone().applyQuaternion(q).negate();
                    const drive = travel.applyQuaternion(q);
                    const edge = flatNormal.clone().cross(dir).normalize();
                    const alignment = Math.abs(drive.dot(edge));
                    const previous = closest(last.a, last.b, height);
                    trace = {
                        part,
                        radius,
                        speed,
                        // Arc travelled by the actual point of contact since
                        // reversal. Freeze at entry so pushing deeper cannot charge it.
                        runup: attack.stroke
                            ? attack.stroke.start.angleTo(dir) * (this.guard + t * (this.length - this.guard))
                            : undefined,
                        alignment,
                        incidence,
                        drive,
                        contactNormal,
                        depth: 0,
                        initial: Math.max(0, radius - previous.distance),
                    };
                }
                const depth = radius - distance - trace.initial;
                if (depth <= trace.depth) continue;
                trace.depth = depth;
                const hit = {
                    ...trace,
                    pos: p.applyQuaternion(q).add(center),
                    normal: dir.clone().cross(trace.drive).normalize(),
                };
                if (!this.best || depth / radius > this.best.depth / this.best.radius) this.best = hit;
                // An earlier wound on this arm cannot remove the other hand.
                if ((!injury || Math.floor(injury.part / 3) !== Math.floor(part / 3)) && this.accepts(hit)) return hit;
            }
            this.contacts[part] = trace;
        }
        return null;
    }
}
