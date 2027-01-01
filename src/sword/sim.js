import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V } from 'three';
import { JudoAthlete, HZ, READY, TUNING } from '../judo/sim.js';
export { HZ, READY };
export const LENGTH = 1.06,
    GUARD = 0.1;
const clip = (n, l, h) => Math.min(h, Math.max(n, l));
const toward = (n, t, max) => n + clip(t - n, -max, max);
const point = (b) => new V().copy(b.translation());
const axis = (a) => new V(Math.cos(a), Math.sin(a), 0);
const duration = Math.round(0.34 * HZ);
export class SwordLab {
    anchors = [];
    world = new RAPIER.World(new V(0, -9.81, 0));
    mode = 'tip';
    angle = 0.86;
    offset = new V(0.39, -0.08, 0);
    pose = null;
    attack = null;
    result = null;
    serial = 0;
    constructor() {
        const world = this.world;
        world.timestep = 1 / HZ;
        const floor = world.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.05, 8)
                .setTranslation(0, -0.05, 0)
                .setFriction(0.2)
                .setCollisionGroups(0x20005),
        );
        this.actors = [-1, 1].map(
            (sign) =>
                new JudoAthlete({
                    world,
                    floor,
                    startX: sign * 0.67,
                    facing: sign < 0 ? 0 : Math.PI,
                    groups: () => (sign < 0 ? 0x10006 : 0x40003),
                }),
        );
    }
    get control() {
        return this.mode === 'tip' ? LENGTH : (GUARD + LENGTH) / 2;
    }
    get facing() {
        return this.actors[1].root.x >= this.actors[0].root.x ? 1 : -1;
    }
    get pivot() {
        return point(this.actors[0].bodies[1]).add(new V(0.05 * this.facing, 0.08, 0.15 * this.facing));
    }
    get hand() {
        return new V().copy(this.actors[0].handPosition('right'));
    }
    place(p) {
        if (this.attack) return;
        this.pose = new V().copy(p).sub(this.pivot).setZ(0);
        this.pose.x *= this.facing;
    }
    strike(p) {
        if (this.attack || !this.actors[0].upright()) return;
        this.pose = null;
        const target = new V().copy(p);
        const d = target.clone().sub(this.pivot);
        const end = clip(Math.atan2(d.y, Math.max(0.04, d.x * this.facing)), -1.43, 1.43);
        const delta = end - this.angle;
        this.attack = {
            start: this.angle,
            end,
            finish: clip(end + clip(delta * 0.46, -0.63, 0.63), -1.58, 2.35),
            origin: this.offset.clone(),
            target,
            age: 0,
            hit: false,
        };
        this.result = null;
    }
    drive() {
        const a = this.attack;
        if (a) {
            const t = ++a.age / duration;
            const progress = t * t * (3 - 2 * t);
            const k = progress < 0.68 ? progress / 0.68 : (progress - 0.68) / 0.32;
            this.angle = progress < 0.68 ? a.start + (a.end - a.start) * k : a.end + (a.finish - a.end) * k;
            const reach = 0.61 - 0.22 * Math.max(0, (progress - 0.68) / 0.32);
            this.offset.copy(a.origin).lerp(axis(this.angle).multiplyScalar(reach), Math.min(1, progress * 2.3));
            this.offset.z = clip(a.target.z - this.pivot.z, -0.28, 0.28) * Math.min(1, progress * 2);
        } else if (this.pose) {
            // Solve p = wrist + control * blade axis, with the wrist inside arm reach.
            const v = this.pose.clone().sub(new V(0.28, -0.06, 0));
            const angle = clip(Math.atan2(v.y, v.x), -1.55, 2.55);
            this.angle = toward(this.angle, angle, 5 / HZ);
            const goal = this.pose.clone().addScaledVector(axis(angle), -this.control);
            goal.x = clip(goal.x, 0.09, 0.61);
            goal.clampLength(0, 0.62);
            this.offset.add(goal.sub(this.offset).clampLength(0, 2.8 / HZ));
        }
        const self = this.actors[0];
        self.reachWeight = 1;
        const right = this.pivot.add(new V(this.offset.x * this.facing, this.offset.y, this.offset.z));
        self.gripTargets = {
            right,
            left: point(self.bodies[1]).add(new V(0.24 * this.facing, -0.12, -0.23 * this.facing)),
        };
    }
    contact() {
        const a = this.attack;
        if (!a || a.hit || a.age < duration * 0.12) return;
        const hand = this.hand,
            dir = this.direction();
        const ray = new RAPIER.Ray(hand.clone().addScaledVector(dir, GUARD), dir);
        const hit = this.world.castRay(ray, LENGTH - GUARD, true, undefined, 0x10004);
        if (!hit) return;
        const body = hit.collider.parent();
        const part = this.actors[1].bodies.indexOf(body);
        if (part < 0) return;
        a.hit = true;
        const pos = ray.pointAt(hit.timeOfImpact);
        const impulse = new V(this.facing, clip(a.end - a.start, -0.75, 0.75), dir.z).normalize().multiplyScalar(9);
        body.applyImpulseAtPoint(impulse, pos, true);
        this.result = {
            id: ++this.serial,
            pos,
            label: part === 2 ? '머리' : part < 2 ? '몸통' : part < 9 ? '다리' : '팔',
        };
    }
    direction() {
        const dir = axis(this.angle);
        dir.x *= this.facing;
        if (this.attack) {
            const d = this.attack.target.clone().sub(this.hand);
            dir.z =
                clip(d.z / Math.max(0.32, Math.hypot(d.x, d.y)), -0.65, 0.65) *
                Math.min(1, this.attack.age / (duration * 0.3));
        }
        return dir.normalize();
    }
    step(move = new V()) {
        this.drive();
        const states = this.actors.map((p, i) => {
            const foe = this.actors[1 - i];
            // Replant near the resting position so waiting between A/B trials
            // doesn't steadily stretch the distance between the athletes.
            const walking = !i && move.lengthSq() > 0;
            if (!this.anchors[i] || walking || p.recovering) this.anchors[i] = p.root.clone();
            const correction = this.anchors[i].clone().sub(p.root).multiplyScalar(8).clampLength(0, 0.48);
            const cmd = p.groundCommand({
                move: walking ? move.clone().clampLength(0, 1).multiplyScalar(TUNING.walkSpeed) : correction,
            });
            for (const k of ['x', 'z']) if (Math.abs(p.root[k]) > 2.5 && cmd.move[k] * p.root[k] > 0) cmd.move[k] = 0;
            const stance = p.setStance(cmd.move, foe);
            return p.prepare({ ...cmd, support: stance.support, face: foe.root });
        });
        this.world.step();
        this.actors.forEach((p, i) => p.finish(states[i]));
        this.contact();
        if (this.attack?.age >= duration) {
            if (!this.attack.hit) this.result = { id: ++this.serial, label: '빗나감' };
            this.attack = null;
        }
    }
    snapshot() {
        return {
            players: this.actors.map((p) => p.snapshot().parts),
            hand: this.hand,
            tip: this.hand.addScaledVector(this.direction(), LENGTH),
            ratio: this.control / LENGTH,
            mode: this.mode,
            target: this.attack?.target,
            result: this.result,
        };
    }
}
