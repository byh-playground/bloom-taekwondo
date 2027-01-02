import { WoodenRing } from './wooden-ring.js';
import { Rival } from '../ai/rival.js';
import { Stroke } from './stroke.js';
import { Blade, clip, duration } from './blade.js';
export { LENGTH, GUARD } from './blade.js';
import { Fracture } from './fracture.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V } from 'three';
import { PhysicalAthlete, HZ, READY, TUNING } from '../../shared/physics/athlete.js';
export { HZ, READY };
export class SwordLab {
    anchors = [];
    world = new RAPIER.World(new V(0, -9.81, 0));
    elapsed = 0;
    score = [0, 0];
    wounds = [null, null];
    rival = new Rival(HZ);
    warning = null;
    pause = 0;
    result = null;
    serial = 0;
    constructor({
        dual = false,
        sparring = true,
        ring = false,
        separation = sparring ? (ring ? 2.7 : 3.2) : 1.34,
    } = {}) {
        this.dual = dual;
        this.ring = ring ? new WoodenRing() : null;
        const world = this.world;
        world.timestep = 1 / HZ;
        world.maxCcdSubsteps = 4;
        const floor = world.createCollider(
            (this.ring ? RAPIER.ColliderDesc.cylinder(0.05, this.ring.radius) : RAPIER.ColliderDesc.cuboid(8, 0.05, 8))
                .setTranslation(0, -0.05, 0)
                .setFriction(0.2)
                .setCollisionGroups(0x20015),
        );
        this.actors = [-1, 1].map(
            (sign) =>
                new PhysicalAthlete({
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
    get ended() {
        return this.ring?.finished(this.elapsed / HZ) || this.cut?.finished;
    }
    place(p) {
        if (!this.cut) this.blades[0].place(p);
    }
    strike(p) {
        if (!this.cut) this.blades[0].strike(p);
    }
    input(kind, value, seat = 0) {
        if (!this.cut && !this.ring?.loss) this.blades[seat]?.input(kind, value);
    }
    incoming(seat = 0) {
        const rival = this.blades[1 - seat];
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
        this.ring?.steer(move, rival.owner.root, gap.normalize(), distance, true);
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
                if (defender.attack?.stroke || defender.extended) return;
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
            const hit = this.ring
                ? (sever ?? a.sweep.best)
                : (sever ?? (finished || a.stroke?.phase === 'recover' ? a.sweep.best : null));
            if (hit && this.ring) {
                const impulse = this.ring.strike(blade, hit, a.stroke?.kind ?? 'heavy');
                if (impulse) {
                    a.hit = true;
                    this.score[i]++;
                    this.result = {
                        id: ++this.serial,
                        pos: hit.pos,
                        metrics: hit,
                        at: this.elapsed,
                        victim: 1 - i,
                        kind: a.stroke?.kind ?? 'heavy',
                        label: '목검 타격',
                        transfer: impulse,
                    };
                    this.anchors[1 - i] = null;
                }
            }
            if (hit && !this.ring) {
                const { part, pos } = hit;
                const area = part === 2 ? '머리' : part < 2 ? '몸통' : part < 9 ? '다리' : '팔';
                a.hit = true;
                this.score[i]++;
                this.result = {
                    id: ++this.serial,
                    pos,
                    metrics: hit,
                    at: this.elapsed,
                    victim: 1 - i,
                    kind: a.stroke?.kind ?? 'heavy',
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
                        dropped.grip = null;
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
            if (!a.hit && (!i || this.dual))
                this.result = {
                    id: ++this.serial,
                    seat: i,
                    label: '빗나감',
                };
            blade.attack = null;
        }
    }
    step(move = new V(), second = null) {
        if (this.ended) return;
        this.elapsed++;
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
        if (this.ring?.loss) {
            move = new V();
            second = new V();
        }
        const other = second ? this.blades[1].vector(-second.z, 0, second.x) : this.opponent();

        for (const blade of this.blades) {
            blade.drive();
            blade.motor();
        }
        const states = this.actors.map((p, i) => {
            const foe = this.actors[1 - i];
            // Replant near the resting position so waiting between A/B trials
            // doesn't steadily stretch the distance between the athletes.
            const input = i ? other : this.blades[0].vector(-move.z, 0, move.x);
            const walking = input.lengthSq() > 0;
            if (!this.anchors[i] || walking || p.recovering) this.anchors[i] = p.root.clone();
            const correction = this.anchors[i].clone().sub(p.root).multiplyScalar(8).clampLength(0, 0.48);
            const cmd = p.motionCommand({
                move: walking
                    ? input.clone().clampLength(0, 1).multiplyScalar(TUNING.walkSpeed)
                    : this.ring
                      ? new V()
                      : correction,
            });
            if (!this.ring)
                for (const k of ['x', 'z'])
                    if (Math.abs(p.root[k]) > 2.5 && cmd.move[k] * p.root[k] > 0) cmd.move[k] = 0;
            return p.prepare({ ...cmd, face: foe.root });
        });
        this.world.step();
        this.actors.forEach((p, i) => p.finish(states[i]));

        if (!this.ring?.loss) this.clash();
        this.blades.forEach((blade, i) => {
            if (!this.cut && !this.ring?.loss) this.contact(blade, i);
        });
        this.ring?.settle(this.actors, this.elapsed / HZ);
    }
    capture() {
        const injury = (w) => w && [w.age, w.victim, w.part, w.point, w.normal];
        return {
            elapsed: this.elapsed,
            ring: this.ring?.capture(),
            anchors: this.anchors,
            score: this.score,
            pause: this.pause,
            result: this.result,
            serial: this.serial,
            actors: this.actors.map((a) => a.capture()),
            blades: this.blades.map((b) => b.capture()),
            injuries: [...this.wounds, this.cut].map(injury),
        };
    }
    restore(bytes, state, injuries) {
        const old = this.world;
        this.world = RAPIER.World.restoreSnapshot(bytes);
        this.actors.forEach((a, i) => a.restore(this.world, state.actors[i]));
        this.blades.forEach((b, i) => b.restore(this.world, state.blades[i]));
        ({
            elapsed: this.elapsed,
            anchors: this.anchors,
            score: this.score,
            pause: this.pause,
            result: this.result,
            serial: this.serial,
        } = state);
        if (this.ring) this.ring.load(state.ring);
        this.wounds = injuries.slice(0, 2);
        this.cut = injuries[2];
        injuries.forEach((w, i) => w?.rebind(this.world, state.injuries[i][0]));
        old.free();
    }
    snapshot(seat = 0) {
        const incoming = this.incoming(seat);
        const cue = incoming && { x: seat ? -incoming.x : incoming.x, y: incoming.y };
        const own = this.blades[seat].snapshot();
        const order = [seat, 1 - seat];
        if (seat) {
            own.pose = { ...own.pose, x: -own.pose.x };
            own.mark = Stroke.mark(own.pose);
        }
        const injury = (cut) => (cut ? { ...cut.snapshot(), victim: cut.victim ^ seat } : null);
        let result = this.result;
        if (result?.seat !== undefined && result.seat !== seat) result = null;
        if (result?.metrics) result = { ...result, age: (this.elapsed - result.at) / HZ, victim: result.victim ^ seat };
        if (seat && result) {
            const label = result.label.replace(
                /막기|상대 방어|적중|피격|^내 |^상대 /g,
                (m) =>
                    ({
                        막기: '상대 방어',
                        '상대 방어': '막기',
                        적중: '피격',
                        피격: '적중',
                        '내 ': '상대 ',
                        '상대 ': '내 ',
                    })[m],
            );
            result = { ...result, label };
        }
        return {
            recoveries: order.map((i) => this.actors[i].recoveryMode),
            players: order.map((i) => (this.cut?.victim === i ? this.cut.parts : this.actors[i].snapshot().parts)),
            ring: this.ring?.frame(this.actors, seat),
            cut: injury(this.cut),
            wounds: order.map((i) => (this.cut?.victim === i ? null : injury(this.wounds[i]))),
            ...own,
            opponent: this.blades[1 - seat]?.snapshot(),
            result,
            score: order.map((i) => this.score[i]),
            warning: cue ? Stroke.directions[Stroke.mark(cue)] : null,
            warningAngle: cue ? Math.atan2(cue.y, cue.x) : null,
            pause: this.pause,
        };
    }
}
