import { MIN_EDGE_SPEED } from './contact.js';
import { Vector3 as V } from 'three';

// Seconds, radians. Both attacks commit to the plane of the held pose.
// A compact central guard gives the light cut less room to accelerate.
export class Stroke {
    static directions = ['왼쪽', '상단', '오른쪽', '하단'];
    // Outer edge of the direction marks in the player's guard plane (metres).
    static reach = 0.78;
    static guardSpan = 0.68;
    static markWidth = 0.1;
    static guardDepth = 0.36;
    static outside(pose) {
        return pose.x * pose.x + pose.y * pose.y > Stroke.reach ** 2;
    }
    static mark({ x, y }) {
        return Math.abs(x) > Math.abs(y) ? (x < 0 ? 0 : 2) : y > 0 ? 1 : 3;
    }
    phase = 'draw';
    ticks = 0;
    active = false;
    constructor(kind, pose, hz) {
        this.kind = kind;
        this.outside = Stroke.outside(pose);
        this.hz = hz;
        const heavy = kind === 'heavy';
        const extension = Math.min(1, pose.length() / Stroke.reach);
        this.extension = extension;
        this.angle = heavy ? 1.85 : 0.56 + 0.93 * extension;
        this.draw = Math.round(hz * (heavy ? 0.31 : 0.16));
        this.swing = Math.round(hz * (heavy ? 0.29 : 0.255));
        this.recover = Math.round(hz * (heavy ? 0.36 : 0.16));
        this.speed = heavy ? 21 : 3 + 12 * extension ** 2;
        this.pose = pose.clone().normalize();
    }
    step(blade, a) {
        a.age++;
        this.ticks++;
        const axis = a.axis,
            center = a.center;
        const arc = (theta) =>
            center.clone().multiplyScalar(Math.cos(theta)).addScaledVector(axis, Math.sin(theta)).normalize();
        const grip = (reach, spread) =>
            new V(
                reach,
                center.y * 0.5 + spread * this.pose.y,
                center.dot(blade.lateral) * 0.5 + spread * this.pose.x,
            ).clampLength(0, 0.68);
        if (this.phase === 'draw') {
            const t = Math.min(1, this.ticks / this.draw);
            const wind = arc(this.angle);
            const blend = t * t * (3 - 2 * t);
            blade.command = a.start.clone().lerp(wind, blend).normalize();
            blade.offset.copy(a.origin).lerp(grip(0.19, 0.38), blend);
            // A blocked draw cannot turn into a damaging swing on timeout.
            const dir = blade.direction();
            if (t === 1 && dir.dot(wind) > 0.971 && new V().copy(blade.body.angvel()).length() < 5) {
                this.start = dir;
                this.phase = 'swing';
                this.ticks = 0;
            } else if (this.ticks > this.draw + 0.2 * this.hz) this.recovery(blade);
        } else if (this.phase === 'swing') {
            const u = this.ticks / this.swing;
            const theta = this.angle * (1 - 2 * u * u * (3 - 2 * u));
            blade.command = arc(theta);
            const reach = 0.19 + (this.kind === 'heavy' ? 0.49 : 0.14 + 0.28 * this.extension) * Math.sin(Math.PI * u);
            blade.offset.copy(grip(reach, 0.38 * Math.cos(Math.PI * u)));
            // Count only travel after the actual reversal, relative to the wrist.
            this.active =
                this.outside &&
                new V().copy(blade.body.angvel()).dot(center.clone().cross(axis).normalize()) * -a.sweep.length >=
                    MIN_EDGE_SPEED &&
                this.start.dot(blade.direction()) < 0.965 &&
                this.start.dot(axis) > blade.direction().dot(axis);
            if (this.ticks >= this.swing) this.recovery(blade);
        } else {
            blade.command = this.finish;
            blade.offset.lerp(new V(0.32, -0.09, 0), 0.12);
        }
    }
    recovery(blade) {
        this.finish = blade.direction();
        this.phase = 'recover';
        this.active = false;
        this.ticks = 0;
    }
    done() {
        return this.phase === 'recover' && this.ticks >= this.recover;
    }
}
