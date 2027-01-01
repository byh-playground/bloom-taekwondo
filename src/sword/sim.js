import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V, Quaternion } from 'three';
import { JudoAthlete, HZ, READY, TUNING } from '../judo/sim.js';
export { HZ, READY };
export const LENGTH = 1.06,
    GUARD = 0.1;
const clip = (n, l, h) => Math.min(h, Math.max(n, l));
const toward = (n, t, max) => n + clip(t - n, -max, max);
const point = (b) => new V().copy(b.translation());
const axis = (a) => new V(Math.cos(a), Math.sin(a), 0);
const duration = Math.round(0.34 * HZ);

const X = new V(1, 0, 0);
class Blade {
    mode = 'tip';
    offset = new V(0.39, -0.08, 0);
    pose = null;
    attack = null;
    stun = 0;
    constructor(world, owner, foe, sign) {
        this.owner = owner;
        this.foe = foe;
        this.sign = sign;
        this.side = sign === 1 ? 'right' : 'left';
        this.angle = sign === 1 ? 1.46 : 1.85;
        const h = this.hand;
        const q = new Quaternion().setFromUnitVectors(X, this.desired());
        this.body = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(h.x, h.y, h.z)
                .setRotation(q)
                .setCcdEnabled(true)
                .setGravityScale(0)
                .setAngularDamping(1),
        );
        const shape = RAPIER.ColliderDesc.capsule((LENGTH - GUARD) / 2 - 0.035, 0.035)
            .setTranslation((LENGTH + GUARD) / 2, 0, 0)
            .setRotation(new Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI / 2))
            .setCollisionGroups(0x80008)
            .setMass(0.36)
            .setRestitution(0.48)
            .setFriction(0.28);
        this.collider = world.createCollider(shape, this.body);
        world.createImpulseJoint(
            RAPIER.JointData.spherical(new V(), new V()),
            owner.bodies[sign === 1 ? 11 : 14],
            this.body,
            true,
        );
    }
    direction() {
        return X.clone().applyQuaternion(this.body.rotation());
    }
    actualAngle() {
        const d = this.direction();
        return Math.atan2(d.y, d.x * this.facing);
    }
    desired() {
        const dir = axis(this.angle);
        dir.x *= this.facing;
        const z = this.attack?.target.z ?? this.owner.root.z + 0.045 * this.facing * this.sign;
        dir.z = clip((z - this.hand.z) / 0.88, -0.6, 0.6);
        return dir.normalize();
    }
    motor() {
        if (this.stun) {
            this.stun--;
            this.angle = this.actualAngle();
            const spin = new V().copy(this.body.angvel()).clampLength(0, 10);
            this.body.setAngvel(spin.multiplyScalar(0.86), true);
            return;
        }
        const q = new Quaternion().setFromUnitVectors(this.direction(), this.desired());
        const speed = new V(q.x, q.y, q.z)
            .normalize()
            .multiplyScalar(Math.min(this.attack ? 24 : 9, 2 * Math.acos(clip(q.w, -1, 1)) * 48));
        const omega = new V().copy(this.body.angvel());
        this.guardSpeed = Math.abs(omega.z);
        this.body.setAngvel(omega.add(speed.sub(omega).clampLength(0, this.attack ? 6 : 3)), true);
    }
    deflect() {
        this.stun = Math.round(0.32 * HZ);
        this.pose = null;
        this.attack = null;
        this.angle = this.actualAngle();
    }
    snapshot() {
        const hand = point(this.body);
        return {
            hand,
            tip: hand.clone().addScaledVector(this.direction(), LENGTH),
            ratio: this.control / LENGTH,
            target: this.attack?.target,
        };
    }
    get control() {
        return this.mode === 'tip' ? LENGTH : (GUARD + LENGTH) / 2;
    }
    get facing() {
        return this.foe.root.x >= this.owner.root.x ? 1 : -1;
    }
    get pivot() {
        return point(this.owner.bodies[1]).add(new V(0.05 * this.facing, 0.08, 0.045 * this.facing * this.sign));
    }
    get hand() {
        return new V().copy(this.owner.handPosition(this.side));
    }
    place(p) {
        if (this.stun || this.attack) return;
        this.pose = new V().copy(p).sub(this.pivot).setZ(0);
        this.pose.x *= this.facing;
    }
    strike(p) {
        if (this.stun || this.attack || !this.owner.upright()) return;
        this.pose = null;
        const target = new V().copy(p);
        const d = target.clone().sub(this.pivot);
        const end = clip(Math.atan2(d.y, Math.max(0.04, d.x * this.facing)), -1.43, 1.43);
        this.angle = this.actualAngle();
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
        const self = this.owner;
        self.reachWeight = 1;
        const right = this.pivot.add(new V(this.offset.x * this.facing, this.offset.y, this.offset.z));
        self.gripTargets = {
            [this.side]: right,
            [this.sign === 1 ? 'left' : 'right']: point(self.bodies[1]).add(
                new V(0.24 * this.facing, -0.12, -0.23 * this.facing * this.sign),
            ),
        };
    }
}
export class SwordLab {
    anchors = [];
    world = new RAPIER.World(new V(0, -9.81, 0));
    mode = 'tip';
    score = [0, 0];
    clock = 0;
    warning = null;
    result = null;
    serial = 0;
    constructor({ sparring = true } = {}) {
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

        this.blades = [new Blade(world, this.actors[0], this.actors[1], 1)];
        if (sparring) this.blades.push(new Blade(world, this.actors[1], this.actors[0], -1));
    }
    place(p) {
        this.blades[0].place(p);
    }
    strike(p) {
        this.blades[0].strike(p);
    }
    opponent() {
        const rival = this.blades[1];
        const move = new V();
        if (!rival) return move;
        const [player, enemy] = this.actors;
        const gap = player.root.clone().sub(enemy.root);
        const tick = this.clock % (HZ * 2),
            cycle = Math.floor(this.clock / (HZ * 2));
        if (tick === 0) this.warning = null;
        if (rival.stun || rival.attack || !enemy.upright()) return move;
        if (tick < HZ) {
            if (tick === 0 || tick === 45)
                rival.place(rival.pivot.add(new V(rival.facing * (cycle % 2 ? 0.53 : 0.12), 0.96, 0)));
            if (gap.length() > 1.4 || gap.length() < 1.2)
                move.copy(gap)
                    .normalize()
                    .multiplyScalar(gap.length() > 1.4 ? 0.64 : -0.42);
            move.z = clip(gap.z * 2, -0.65, 0.65);
        }
        if (tick === HZ) {
            const high = cycle % 3 !== 1;
            this.warning = high ? '상단' : '하단';
            rival.place(rival.pivot.add(new V(0.06 * rival.facing, high ? 1.18 : -0.92, 0)));
        }
        if (tick === Math.round(1.64 * HZ)) {
            rival.strike(point(player.bodies[cycle % 3 === 0 ? 2 : 1]));
            this.warning = null;
        }
        return move;
    }
    clash() {
        const [a, b] = this.blades;
        if (!b || a.stun || b.stun) return;
        this.world.contactPair(a.collider, b.collider, (m) => {
            let impulse = 0;
            for (let j = 0; j < m.numContacts(); j++) impulse += m.contactImpulse(j);
            if (impulse < 0.018 || !m.numSolverContacts()) return;
            const pos = m.solverContactPoint(0);
            const attacks = this.blades.filter((x) => x.attack && !x.attack.hit);
            if (!attacks.length) return;
            const parry = attacks.length === 2 || this.blades.some((x) => !x.attack && x.guardSpeed > 3.5);
            for (const blade of attacks) blade.deflect();
            this.result = {
                id: ++this.serial,
                pos,
                impulse,
                label: parry ? '쳐내기' : attacks[0] === b ? '막기' : '상대 방어',
            };
        });
    }
    contact(blade, i) {
        const a = blade.attack;
        if (!a) return;
        if (!a.hit && a.age >= duration * 0.12) {
            const dir = blade.direction(),
                hand = point(blade.body);
            const ray = new RAPIER.Ray(hand.addScaledVector(dir, GUARD), dir);
            const hit = this.world.castRay(ray, LENGTH - GUARD, true, undefined, i ? 0x40001 : 0x10004);
            if (hit) {
                const body = hit.collider.parent(),
                    part = blade.foe.bodies.indexOf(body);
                if (part >= 0) {
                    a.hit = true;
                    const pos = ray.pointAt(hit.timeOfImpact);
                    body.applyImpulseAtPoint(
                        new V(blade.facing, clip(a.end - a.start, -0.75, 0.75), dir.z).normalize().multiplyScalar(9),
                        pos,
                        true,
                    );
                    this.score[i]++;
                    const area = part === 2 ? '머리' : part < 2 ? '몸통' : part < 9 ? '다리' : '팔';
                    this.result = { id: ++this.serial, pos, label: area + (i ? ' 피격' : ' 적중') };
                }
            }
        }
        if (a.age >= duration) {
            if (!a.hit && !i) this.result = { id: ++this.serial, label: '빗나감' };
            blade.attack = null;
        }
    }
    step(move = new V()) {
        const ai = this.opponent();
        this.clock++;
        this.blades[0].mode = this.mode;
        for (const blade of this.blades) {
            blade.drive();
            blade.motor();
        }
        const states = this.actors.map((p, i) => {
            const foe = this.actors[1 - i];
            // Replant near the resting position so waiting between A/B trials
            // doesn't steadily stretch the distance between the athletes.
            const input = i ? ai : move;
            const walking = input.lengthSq() > 0;
            if (!this.anchors[i] || walking || p.recovering) this.anchors[i] = p.root.clone();
            const correction = this.anchors[i].clone().sub(p.root).multiplyScalar(8).clampLength(0, 0.48);
            const cmd = p.motionCommand({
                move: walking ? input.clone().clampLength(0, 1).multiplyScalar(TUNING.walkSpeed) : correction,
            });
            for (const k of ['x', 'z']) if (Math.abs(p.root[k]) > 2.5 && cmd.move[k] * p.root[k] > 0) cmd.move[k] = 0;
            return p.prepare({ ...cmd, face: foe.root });
        });
        this.world.step();
        this.actors.forEach((p, i) => p.finish(states[i]));

        this.clash();
        this.blades.forEach((blade, i) => this.contact(blade, i));
    }
    snapshot() {
        return {
            players: this.actors.map((p) => p.snapshot().parts),
            ...this.blades[0].snapshot(),
            opponent: this.blades[1]?.snapshot(),
            mode: this.mode,
            result: this.result,
            score: [...this.score],
            warning: this.warning,
        };
    }
}
