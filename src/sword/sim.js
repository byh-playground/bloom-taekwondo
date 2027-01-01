import { Rival } from './rival.js';
import { Stroke } from './stroke.js';
import { EdgeSweep } from './contact.js';
import { Fracture } from './fracture.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V, Quaternion } from 'three';
import { JudoAthlete, HZ, READY, TUNING } from '../judo/sim.js';
export { HZ, READY };
export const LENGTH = 1.06,
    GUARD = 0.1,
    BLADE_CENTER = (GUARD + LENGTH) / 2;
const clip = (n, l, h) => Math.min(h, Math.max(n, l));
const point = (b) => new V().copy(b.translation());
const duration = Math.round(0.48 * HZ);
const up = new V(0, 1, 0);
const X = new V(1, 0, 0);
class Blade {
    offset = new V(0.39, -0.08, 0);

    attack = null;
    pose = new V();
    stun = 0;
    constructor(world, owner, foe, sign) {
        this.owner = owner;
        this.foe = foe;
        this.sign = sign;
        this.side = sign === 1 ? 'right' : 'left';
        this.lane = sign;
        this.pose.x = sign * Stroke.guardSpan;
        this.reach = 0.9;
        this.height = 0;
        this.command = this.vector(0.1, 0.95, 0.32 * sign);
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
        const shape = RAPIER.ColliderDesc.capsule((LENGTH - GUARD) / 2 - 0.047, 0.047)
            .setTranslation((LENGTH + GUARD) / 2, 0, 0)
            .setRotation(new Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI / 2))
            .setCollisionGroups(0x80008)
            .setMass(0.36)
            .setRestitution(0.48)
            .setFriction(0.28);
        this.collider = world.createCollider(shape, this.body);
        this.grip = world.createImpulseJoint(
            RAPIER.JointData.spherical(new V(), new V()),
            owner.bodies[sign === 1 ? 11 : 14],
            this.body,
            true,
        );
    }
    loseArm(world, arm) {
        this.attack = null;
        this.stun = Math.round(0.18 * HZ);
        if (this.side !== arm) return;
        world.removeImpulseJoint(this.grip, true);
        this.side = arm === 'right' ? 'left' : 'right';
        const hand = this.owner.bodies[this.side === 'right' ? 11 : 14];
        this.body.setTranslation(hand.translation(), true);
        this.body.setLinvel(hand.linvel(), true);
        this.body.setAngvel(new V(), true);
        this.grip = world.createImpulseJoint(RAPIER.JointData.spherical(new V(), new V()), hand, this.body, true);
        this.stun = Math.round(0.42 * HZ);
    }
    direction() {
        return X.clone().applyQuaternion(this.body.rotation());
    }

    edgePosition() {
        const edge = point(this.body).addScaledVector(this.direction(), BLADE_CENTER).sub(point(this.owner.bodies[1]));
        return { x: edge.dot(this.lateral), y: edge.y };
    }
    // Both fighters share the same lateral axis on screen.
    get forward() {
        return this.foe.root.clone().sub(this.owner.root).setY(0).normalize();
    }
    get lateral() {
        return this.forward.cross(up).multiplyScalar(this.sign);
    }
    vector(x, y, z) {
        return this.forward.multiplyScalar(x).addScaledVector(this.lateral, z).setY(y);
    }
    desired() {
        return this.command.clone().normalize();
    }
    motor() {
        if (this.stun) {
            this.stun--;
            this.command = this.direction();
            const spin = new V().copy(this.body.angvel()).clampLength(0, 10);
            this.body.setAngvel(spin.multiplyScalar(0.86), true);
            return;
        }
        const q = new Quaternion().setFromUnitVectors(this.direction(), this.desired());
        const stroke = this.attack?.stroke;
        const limit = stroke?.phase === 'swing' ? stroke.speed : this.attack ? 16 : 14;
        const speed = new V(q.x, q.y, q.z)
            .normalize()
            .multiplyScalar(Math.min(limit, 2 * Math.acos(clip(q.w, -1, 1)) * 48));
        const omega = new V().copy(this.body.angvel());
        this.guardSpeed = omega.length();
        this.body.setAngvel(
            omega.add(
                speed
                    .sub(omega)
                    .clampLength(
                        0,
                        stroke ? (stroke.phase === 'draw' ? 22 : 8) : this.attack ? 6 : this.cursor ? 12 : 3,
                    ),
            ),
            true,
        );
    }
    deflect() {
        this.stun = Math.round(0.46 * HZ);

        this.attack = null;
        this.command = this.direction();
    }
    snapshot() {
        const hand = point(this.body);
        return {
            hand,
            tip: hand.clone().addScaledVector(this.direction(), LENGTH),
            ratio: BLADE_CENTER / LENGTH,
            target: this.attack?.stroke && !this.attack.stroke.active ? undefined : this.attack?.target,
            pose: this.pose,
            mark: Stroke.mark(this.pose),
            outside: this.attack?.stroke?.outside ?? Stroke.outside(this.pose),
            cutting: !!this.attack?.stroke?.active && !this.attack.hit,
            phase: this.attack?.stroke?.phase,
            kind: this.attack?.stroke?.kind,
            lane: this.lane,
            side: this.side,
            stun: this.stun,
        };
    }

    get pivot() {
        return point(this.owner.bodies[1]).add(this.vector(0.05, 0.08, 0));
    }
    get hand() {
        return new V().copy(this.owner.handPosition(this.side));
    }
    place(p) {
        if (this.attack) return;
        const delta = new V().copy(p).sub(this.pivot);
        const side = delta.dot(this.lateral);
        this.lane = delta.y > Math.abs(side) * 1.15 ? 0 : side < 0 ? -1 : 1;
        this.reach = clip(Math.abs(side), 0.35, 1.25);
        this.height = clip(delta.y, -0.42, 0.95);
    }
    strike(p, kind) {
        if (this.stun || this.attack || !this.owner.upright()) return;
        const target = new V().copy(p);
        const d = target.clone().sub(this.pivot);
        const forward = this.forward,
            lateral = this.lateral;
        let axis = this.lane ? lateral.clone().multiplyScalar(this.lane) : up.clone();
        const center = forward
            .clone()
            .multiplyScalar(Math.max(0.48, d.dot(forward)))
            .addScaledVector(lateral, d.dot(lateral))
            .setY(d.y)
            .normalize();
        const stroke = kind ? new Stroke(kind, this.pose, HZ) : null;
        if (stroke) {
            axis = this.vector(0, stroke.pose.y, stroke.pose.x);
            axis.addScaledVector(center, -axis.dot(center)).normalize();
        }
        this.attack = {
            stroke,
            sweep: new EdgeSweep(GUARD, LENGTH, HZ),
            axis,
            center,
            target,
            start: this.direction(),
            origin: this.offset.clone(),
            age: 0,
            hit: false,
        };
    }
    input(kind, value) {
        if (kind === 'cancel') {
            this.cursor = null;
            this.pose.set(this.lane * Stroke.guardSpan, this.lane ? 0 : Stroke.guardSpan, 0);
            return;
        }
        if (kind === 'light' || kind === 'heavy') {
            this.strike(point(this.foe.bodies[1]), kind);
            return;
        }
        if (kind !== 'hover') return;
        this.cursor = new V(value.x, value.y, 0).clampLength(0, 1.65);
        this.rayX = value.rayX;
        this.rayY = value.rayY;
    }
    follow() {
        // Preserve the input for attack eligibility. Limit only the wrist
        // target so aiming at the outer rim cannot overextend a guard.
        const { x, y } = Stroke.outside(this.cursor)
            ? this.cursor
            : this.cursor.clone().clampLength(0, Stroke.reach - Stroke.markWidth / 2);
        this.pose.lerp(this.cursor, 0.24);
        if (this.pose.lengthSq() < 0.0001) this.pose.set(0.01 * this.lane || 0.01, 0, 0);
        this.lane = y > Math.abs(x) * 1.15 ? 0 : x < 0 ? -1 : 1;
        const goal = point(this.owner.bodies[1]).add(this.vector(Stroke.guardDepth, y, x));
        if (!Stroke.outside(this.pose)) {
            // Keep the hand behind the blade. Blend into a hanging
            // high guard or an upright side guard near the marked arcs.
            const side = clip(x / Stroke.guardSpan, -1, 1),
                high = clip((y - Math.abs(x) * 0.65) / Stroke.guardSpan, 0, 1);
            const lean = Math.abs(side) * (1 - high);
            const dir = new V(
                0.82 - 0.7 * Math.max(high, lean),
                clip(y * 0.86, -0.95, 0.6) * (1 - lean) * (1 - high) + lean * 0.94 + high * 0.28,
                side * 0.5 - high * 0.94,
            ).normalize();
            // Lower the cross-body guard earlier to keep the wrist behind the edge.
            const across = this.side === 'right' ? x < 0 : x > 0;
            const low = Stroke.mark(this.pose) === 3 || y < -Math.abs(x) * (across ? 0.21 : 0.8);
            if (low) dir.set(0.18, -0.38, -0.91).normalize();
            const wrist = new V(Stroke.guardDepth, y - dir.y * BLADE_CENTER, x - dir.z * BLADE_CENTER);
            if (low && across && y < 0) wrist.y += clip(0.35 + y, 0, Math.min(0.045, -y * 0.16));
            if (low) wrist.z = 0.32 + x * 0.24;
            wrist.y = clip(wrist.y, -0.44, 0.5);
            wrist.z = clip(wrist.z, -0.46, 0.46);
            this.offset.lerp(wrist.clampLength(0, 0.65), 0.3);
            const guard = this.vector(dir.x, dir.y, dir.z);
            // Keep the low guard across the legs. Tilting it toward the
            // pointer here exposes the wrist to a rising cut.
            if (low) {
                this.command = guard;
                return;
            }
            const aim = goal.sub(this.hand);
            const ray = this.vector(-1, this.rayY ?? 0, this.rayX ?? 0).normalize();
            // Correct the projected midpoint while preserving the blocking angle.
            const error = aim.addScaledVector(guard, -BLADE_CENTER);
            error.addScaledVector(ray, -error.dot(ray)).clampLength(0, 0.19);
            this.command = guard.multiplyScalar(BLADE_CENTER).add(error).normalize();
            return;
        }
        const local = goal.clone().sub(this.pivot);
        const span = local.dot(this.lateral);
        const reach = clip(0.61 - 0.16 * Math.hypot(span, local.y) + (LENGTH - BLADE_CENTER) * 0.18, 0.31, 0.65);
        const wrist = new V(reach, clip(local.y * 0.38, -0.44, 0.48), clip(span * 0.36, -0.46, 0.46)).clampLength(
            0,
            0.68,
        );
        this.offset.lerp(wrist, 0.39);
        const depth = clip(local.dot(this.forward) - wrist.x, 0.46, BLADE_CENTER);
        this.command = this.vector(depth, local.y - wrist.y, span - wrist.z).normalize();

        // Project the cursor onto the blade's reachable sphere. These
        // slopes come from the camera ray in the fighter's local basis.
        const ray = this.vector(-1, this.rayY ?? 0, this.rayX ?? 0).normalize();
        const d = goal.sub(this.hand);
        const t = -d.dot(ray);
        const sq = BLADE_CENTER ** 2 - d.lengthSq() + t * t;
        if (sq >= 0) this.command = d.addScaledVector(ray, t - Math.sqrt(sq)).normalize();
    }
    guard() {
        // The idle guard uses a fixed stance without a pointer target.
        const side = this.lane;
        const c = LENGTH;
        const high = !side;
        const tilt = clip((this.reach - 0.32) / c, 0.17, 0.62);
        const dir = high ? new V(0.12, 0.28, -0.95) : new V(0.1, 1, side * tilt);
        dir.normalize();
        const y = high ? clip(this.height - c * dir.y, 0.31, 0.53) : clip(this.height - c * dir.y, -0.43, -0.06);
        const z = high ? clip(-c * dir.z * 0.53, 0.2, 0.4) : side * clip(this.reach - c * tilt, 0.22, 0.42);
        this.offset.lerp(new V(0.34, y, z).clampLength(0, 0.65), 0.27);
        this.command = this.vector(dir.x, dir.y, dir.z);
    }
    swing(a) {
        const t = ++a.age / duration;
        // Draw back on the selected side, sweep through the clicked point,
        // then follow through on the far side. The solver can stop the cut.
        const wind = a.axis.clone().addScaledVector(this.forward, -0.18).normalize();
        const u = clip((t - 0.26) / 0.74, 0, 1);
        const sweep = (1 - 2 * u * u * (3 - 2 * u)) * 1.58;
        const dir = a.center
            .clone()
            .multiplyScalar(Math.cos(sweep))
            .addScaledVector(a.axis, Math.sin(sweep))
            .normalize();
        this.command =
            t < 0.26
                ? a.start
                      .clone()
                      .lerp(wind, t / 0.26)
                      .normalize()
                : dir;
        const reach = 0.28 + 0.32 * Math.sin(Math.PI * u);
        const wrist = new V(
            reach,
            clip(a.center.y * 0.5 + Math.sin(sweep) * a.axis.y * 0.36, -0.42, 0.48),
            clip(a.center.dot(this.lateral) * 0.5 + Math.sin(sweep) * this.lane * 0.44, -0.48, 0.48),
        );
        this.offset.copy(a.origin).lerp(wrist, Math.min(1, t * 4));
    }
    drive() {
        if (!this.stun) {
            if (this.attack?.stroke) this.attack.stroke.step(this, this.attack);
            else if (!this.attack && this.cursor) this.follow();
            else if (this.attack) this.swing(this.attack);
            else this.guard();
        }
        const self = this.owner;
        self.reachWeight = 1;
        self.gripTargets = {
            [this.side]: this.pivot.add(this.vector(this.offset.x, this.offset.y, this.offset.z)),
            [this.side === 'right' ? 'left' : 'right']: point(self.bodies[1]).add(this.vector(0.24, -0.12, -0.23)),
        };
    }
}
export class SwordLab {
    anchors = [];
    world = new RAPIER.World(new V(0, -9.81, 0));
    score = [0, 0];
    wounds = [null, null];
    rival = new Rival(HZ);
    warning = null;
    pause = 0;
    result = null;
    serial = 0;
    constructor({ sparring = true, separation = sparring ? 3.2 : 1.34 } = {}) {
        const world = this.world;
        world.timestep = 1 / HZ;
        world.maxCcdSubsteps = 4;
        const floor = world.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.05, 8)
                .setTranslation(0, -0.05, 0)
                .setFriction(0.2)
                .setCollisionGroups(0x20015),
        );
        this.actors = [-1, 1].map(
            (sign) =>
                new JudoAthlete({
                    world,
                    floor,
                    startX: (sign * separation) / 2,
                    facing: sign < 0 ? 0 : Math.PI,
                    groups: () => (sign < 0 ? 0x10006 : 0x40003),
                }),
        );

        this.blades = [new Blade(world, this.actors[0], this.actors[1], 1)];
        if (sparring) this.blades.push(new Blade(world, this.actors[1], this.actors[0], -1));
    }
    place(p) {
        if (!this.cut) this.blades[0].place(p);
    }
    strike(p) {
        if (!this.cut) this.blades[0].strike(p);
    }
    input(kind, value) {
        if (!this.cut) this.blades[0].input(kind, value);
    }
    incoming() {
        const rival = this.blades[1];
        const phase = rival?.attack?.stroke?.phase;
        return phase === 'draw' || phase === 'swing' ? rival.attack.stroke.pose : this.rival.plan;
    }
    opponent() {
        const rival = this.blades[1];
        const move = new V();
        if (!rival || rival.attack || rival.stun || !rival.owner.upright()) return move;
        const gap = rival.foe.root.clone().sub(rival.owner.root).setY(0);
        const distance = gap.length();
        if (distance > 1.36 || distance < 1.15)
            move.copy(gap)
                .normalize()
                .multiplyScalar(clip((distance - 1.28) * 2, -1, 1));
        // Once committed to a pose, follow small changes of range without
        // repeatedly dropping and restarting the telegraph.
        if (distance > (this.warning || this.rival.covering || this.rival.counter ? 1.68 : 1.43)) {
            if (rival.cursor) rival.input('cancel');
            this.rival.reset();
        } else this.rival.step(this.blades[0], rival, distance);
        this.warning = this.rival.plan ? Stroke.directions[Stroke.mark(this.rival.plan)] : null;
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
            // Solver impulse can slow a forward stroke below cutting speed.
            // A blade clash still counts, but a draw or recovery never does.
            const attacks = this.blades.filter(
                (x) =>
                    x.attack &&
                    !x.attack.hit &&
                    (!x.attack.stroke ||
                        (x.attack.stroke.phase === 'swing' && x.attack.stroke.outside && x.attack.stroke.ticks > 0)),
            );
            if (!attacks.length || attacks.every((x) => !x.attack.stroke && x.attack.age < duration * 0.32)) return;
            // Outside the guard a live counter-cut can clash, but simply
            // leaving the sword extended cannot earn a block.
            if (attacks.length === 1) {
                const defender = attacks[0] === b ? a : b;
                if (defender.attack?.stroke || Stroke.outside(defender.pose)) return;
            }
            this.pause = Math.round(0.086 * HZ);
            this.warning = null;
            if (attacks.length === 1 && attacks[0] === a) this.rival.blocked();
            else this.rival.reset();
            const parry = attacks.length === 2 || this.blades.some((x) => !x.attack && x.guardSpeed > 3.5);
            // The later swing meets the incoming cut. Both rebound, but the
            // countering fighter can recover first and exploit the opening.
            const ages = attacks.map((x) => x.attack.age);
            for (const [i, blade] of attacks.entries()) {
                blade.deflect();
                if (ages[i] + 3 < ages[1 - i]) blade.stun = Math.round(0.13 * HZ);
            }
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
        const finished = a.stroke ? a.stroke.done() : a.age >= duration;
        if (!a.hit) {
            const sever = a.sweep.sample(
                blade,
                a.stroke ? a.stroke.active : a.age >= duration * 0.35,
                this.wounds[1 - i],
            );
            const hit = sever ?? (finished || a.stroke?.phase === 'recover' ? a.sweep.best : null);
            if (hit) {
                const { part, pos } = hit;
                const area = part === 2 ? '머리' : part < 2 ? '몸통' : part < 9 ? '다리' : '팔';
                a.hit = true;
                this.score[i]++;
                this.result = {
                    id: ++this.serial,
                    pos,
                    metrics: hit,
                    label: area + (sever ? (i ? ' 피격' : ' 적중') : ' 스침'),
                };
                if (!sever) {
                    blade.foe.bodies[part].applyImpulseAtPoint(
                        hit.drive.clone().multiplyScalar(Math.min(1.8, hit.speed * 0.1)),
                        pos,
                        true,
                    );
                } else {
                    const victim = 1 - i;
                    const cut = new Fracture(
                        this.world,
                        blade,
                        hit,
                        victim,
                        blade.foe.snapshot().parts,
                        this.wounds[victim],
                    );
                    if (cut.live) {
                        this.wounds[victim] = cut;
                        this.pause = Math.round(0.09 * HZ);
                        this.rival.reset();
                        this.warning = null;
                        this.blades[victim]?.loseArm(this.world, cut.arm);
                        // Remove the struck segment and everything below it from
                        // the active rig. The detached mesh has its own bodies.
                        for (let n = part; n < (part < 12 ? 12 : 15); n++) blade.foe.bodies[n].setEnabled(false);
                        this.result.label =
                            (i ? '내 ' : '상대 ') +
                            (cut.arm === 'right' ? '오른' : '왼') +
                            (part % 3 === 2 ? '손' : '팔') +
                            ' 절단';
                        return;
                    }
                    this.cut = cut;
                    this.warning = null;
                    this.pause = Math.round(0.09 * HZ);
                    const dropped = this.blades[1 - i];
                    if (dropped) {
                        this.world.removeImpulseJoint(dropped.grip, true);
                        dropped.collider.setCollisionGroups(0x100002);
                        dropped.body.setGravityScale(1, true);
                        const release = new V().copy(dropped.body.linvel()).clampLength(0, 3);
                        release.addScaledVector(this.cut.drive, Math.min(1.4, this.cut.speed * 0.085));
                        dropped.body.setLinvel(release, true);
                        dropped.body.setAngvel(new V().copy(dropped.body.angvel()).clampLength(0, 8), true);
                        dropped.attack = null;
                    }
                    for (const bone of blade.foe.bodies) bone.setEnabled(false);
                }
            }
        }
        if (finished) {
            if (!a.hit && !i)
                this.result = {
                    id: ++this.serial,
                    label: a.stroke && !a.stroke.outside ? '거리 부족 · 표시 밖에서 시작' : '빗나감',
                };
            blade.attack = null;
        }
    }
    step(move = new V()) {
        if (this.pause > 0) {
            this.pause--;
            return;
        }
        for (const wound of this.wounds) if (wound) wound.age++;
        if (this.cut) {
            const cut = this.cut;
            cut.age++;
            const index = 1 - cut.victim,
                attacker = this.actors[index],
                blade = this.blades[index];
            blade.drive();
            blade.motor();
            if (blade.attack?.stroke ? blade.attack.stroke.done() : blade.attack?.age >= duration) blade.attack = null;
            const cmd = attacker.motionCommand({ move: new V() });
            const state = attacker.prepare({ ...cmd, face: blade.foe.root });
            this.world.step();
            attacker.finish(state);
            return;
        }
        const ai = this.opponent();

        for (const blade of this.blades) {
            blade.drive();
            blade.motor();
        }
        const states = this.actors.map((p, i) => {
            const foe = this.actors[1 - i];
            // Replant near the resting position so waiting between A/B trials
            // doesn't steadily stretch the distance between the athletes.
            const input = i ? ai : this.blades[0].vector(-move.z, 0, move.x);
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
        this.blades.forEach((blade, i) => {
            if (!this.cut) this.contact(blade, i);
        });
    }
    snapshot() {
        const cue = this.incoming();
        return {
            players: this.actors.map((p, i) => (this.cut?.victim === i ? this.cut.parts : p.snapshot().parts)),
            cut: this.cut?.snapshot(),
            wounds: this.wounds.map((w, i) => (w && this.cut?.victim !== i ? w.snapshot() : null)),
            ...this.blades[0].snapshot(),
            opponent: this.blades[1]?.snapshot(),
            result: this.result,
            score: [...this.score],
            warning: cue ? Stroke.directions[Stroke.mark(cue)] : null,
            warningAngle: cue ? Math.atan2(cue.y, cue.x) : null,
            pause: this.pause,
        };
    }
}
