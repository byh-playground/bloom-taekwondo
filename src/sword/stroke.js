import { Vector3 as V } from 'three';

// Coordinates are metres across and above the rival's chest, sampled
// on the camera ray. Consume the polyline at a finite speed, even if
// the whole swipe arrives between physics steps.
export class Stroke {
    points = [];
    released = false;
    idle = 0;
    ready = false;
    tangent = new V();
    constructor(start) {
        this.cursor = start.clone();
    }
    append(p) {
        if (this.released) return;
        const last = this.points.at(-1) ?? this.cursor;
        if (last.distanceToSquared(p) < 1e-6) return;
        this.points.push(p);
        // Discard stale bends after frantic backtracking. A release
        // should not replay seconds of mouse history.
        let remaining = 4;
        for (let i = this.points.length - 1; i > 0; i--) {
            remaining -= this.points[i].distanceTo(this.points[i - 1]);
            if (remaining < 0) {
                this.points.splice(0, i);
                break;
            }
        }
        // Bound pending motion on noisy high-polling mice. Preserve
        // endpoints and thin intermediate samples instead of queuing cuts.
        if (this.points.length > 64) this.points = this.points.filter((_, i) => i % 2 === 0);
    }
    advance(hz) {
        let budget = 15 / hz;
        const old = this.cursor.clone();
        while (this.points.length && budget > 0) {
            const next = this.points[0],
                distance = this.cursor.distanceTo(next);
            if (distance > budget) {
                this.cursor.lerp(next, budget / distance);
                break;
            }
            this.cursor.copy(next);
            budget -= distance;
            this.points.shift();
        }
        const delta = this.cursor.clone().sub(old);
        if (delta.lengthSq() > 1e-10) {
            this.tangent.copy(delta).normalize();
            this.idle = 0;
        } else this.idle++;
    }
    moving(hz) {
        return !!this.tangent.lengthSq() && this.idle < Math.round(0.09 * hz);
    }
    done(hz) {
        return this.released && this.idle >= Math.round(0.065 * hz);
    }
}
