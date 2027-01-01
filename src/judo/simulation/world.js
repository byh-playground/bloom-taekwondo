import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion } from 'three';
import {
    DT,
    ARM,
    LEG,
    clamp,
    normalImpulse,
    PhysicalAthlete as JudoAthlete,
    TUNING,
} from '../../shared/physics/athlete.js';
export { HZ, READY, footReach } from '../../shared/physics/athlete.js';
export { TUNING, JudoAthlete };

// The practice opponent observes the pelvis and committed steps. Only
// the opening footwork is a low probe; actual attacks use motionCommand.
export class JudoOpponent {
    #state = 'approach';
    #timer = 0;
    #liftSide = null;
    #phase = 0;
    #circle = 1;
    #readTime = 0;
    #firstStep = true;
    #release = false;
    #target = null;
    #seed = 7;
    #rand() {
        this.#seed = (this.#seed * 16807) % 2147483647;
        return this.#seed / 2147483647;
    }
    command(self, foe, gripped) {
        this.#timer -= DT;
        const toFoe = new Vector3().copy(foe.root).sub(self.root).setY(0);
        const dist = toFoe.length();
        const dir = dist > 1e-6 ? toFoe.clone().divideScalar(dist) : new Vector3(1, 0, 0);
        const side = new Vector3(-dir.z, 0, dir.x);

        this.#phase += DT;
        let move = new Vector3();
        const aim = {};

        if (self.down || self.recovering) {
            this.#state = 'approach';
            return self.motionCommand({ move, aim });
        }

        // React to a visible pivot, never to the other player's release.
        // Commit to the chosen direction; the opponent can bait this step.
        const angle = new Vector3(1, 0, 0).applyQuaternion(foe.bodies[0].rotation()).dot(dir);
        this.#readTime = gripped && angle > 0.1 ? this.#readTime + DT : 0;
        if (
            gripped &&
            this.#readTime >= 0.25 &&
            (self.footPosition('left').y < 0.1 || self.footPosition('right').y < 0.1) &&
            this.#state === 'approach' &&
            this.#timer <= 0.15
        ) {
            const roll = this.#rand();
            this.#circle = this.#rand() < 0.5 ? 1 : -1;
            this.#state = roll < 0.35 ? 'evade-step' : roll < 0.72 ? 'counter' : 'follow';
            this.#timer = 0.56;
            this.#liftSide = foe.plantSide;
            this.#target = new Vector3().copy(foe.footPosition(foe.plantSide)).setY(0);
            this.#release = false;
        }
        if (this.#state === 'turn-in' || this.#state === 'counter') {
            const counter = this.#state === 'counter';
            const elapsed = (counter ? 0.56 : 0.86) - this.#timer;
            const release = counter ? 0.2 : 0.45;
            const turn = !counter && elapsed < 0.7;
            const kick = gripped && elapsed >= release && !this.#release ? this.#liftSide : null;
            if (kick) this.#release = true;
            if (!this.#release && elapsed >= release - 0.2) {
                if (!this.#target) this.#target = self.root.clone().addScaledVector(dir, 0.43);
                aim[this.#liftSide] = this.#target;
            }
            move = counter
                ? dir
                      .clone()
                      .multiplyScalar(-1)
                      .addScaledVector(side, this.#circle * 0.75)
                : elapsed < release
                  ? dir.clone()
                  : side.multiplyScalar(this.#circle);
            move.setLength(TUNING.walkSpeed);
            if (this.#timer <= 0 || !gripped) {
                this.#state = 'approach';
                this.#timer = 0.65;
            }
            return self.motionCommand({ move, turn, kick, aim });
        }
        if (self.kicking) return self.motionCommand({ move, aim });

        switch (this.#state) {
            case 'evade-step':
                move = side.multiplyScalar(this.#circle).addScaledVector(dir, -1).setLength(TUNING.walkSpeed);
                break;
            case 'circle':
                move = side.multiplyScalar(this.#circle * 0.72).addScaledVector(dir, -0.35);
                break;
            case 'follow':
                move = dir.clone().multiplyScalar(0.8);
                break;
            case 'probe': {
                const sweep = clamp(1 - this.#timer / 0.32, 0, 1);
                aim[this.#liftSide] = self.root
                    .clone()
                    .addScaledVector(dir, 0.48)
                    .addScaledVector(side, (this.#liftSide === 'left' ? -1 : 1) * (0.16 - sweep * 0.52))
                    .setY(0.12);
                move = dir.clone().multiplyScalar(0.55);
                break;
            }
            default: {
                if (!gripped && dist > 0.92) {
                    move = dir.clone().multiplyScalar(TUNING.walkSpeed * 0.85);
                } else if (gripped) {
                    // Push/pull and circle while holding on.
                    const push = 0.85 * Math.cos(this.#phase * 2.5);
                    move = dir
                        .clone()
                        .multiplyScalar(push)
                        .addScaledVector(side, 0.55 * Math.sin(this.#phase * 3.1));
                    if (this.#timer <= 0 && this.#rand() < 0.012) {
                        // Wait for a step toward us or an exposed base before turning in.
                        const closing = -foe.speedAlong(dir);
                        const opening =
                            closing > 0.52 || Math.max(foe.footPosition('left').y, foe.footPosition('right').y) > 0.2;
                        this.#state = this.#firstStep ? 'probe' : opening ? 'turn-in' : 'circle';
                        this.#firstStep = false;
                        this.#release = false;
                        this.#target = null;
                        this.#liftSide = this.#rand() < 0.5 ? 'left' : 'right';
                        this.#timer = this.#state === 'probe' ? 0.62 : 0.86;
                    }
                } else {
                    move = dir.clone().multiplyScalar(0.8);
                }
            }
        }
        if (this.#timer <= 0 && this.#state !== 'approach') {
            this.#state = 'approach';
            this.#timer = 0.3 + this.#rand() * 0.5;
        }
        if (move.length() > TUNING.walkSpeed && gripped) move.setLength(TUNING.walkSpeed);

        return self.motionCommand({ move, aim });
    }
}

// A seat always uses world coordinates. The camera and wire adapter own
// any view rotation. Each player has an independent entry, pivot and block.
class JudoSeat {
    constructor(match, index) {
        this.match = match;
        this.index = index;
    }
    get player() {
        return this.index === 0 ? this.match.player : this.match.opponent;
    }
    get opponent() {
        return this.index === 0 ? this.match.opponent : this.match.player;
    }
    get time() {
        return this.match.time;
    }
    get gripped() {
        return this.match.gripped;
    }
    get reaping() {
        return !!this.#hook?.active;
    }
    get tipping() {
        return this.#hook?.tipping;
    }
    get turning() {
        return !!this.#pivot;
    }
    get throwing() {
        return !!this.#pivot?.dir;
    }
    get released() {
        return this.throwing && this.time - this.#pivot.launch > 0.11;
    }
    capture() {
        return { pivot: this.#pivot, entry: this.#entry, hook: this.#hook, broken: this.#broken };
    }
    restore({ pivot, entry, hook, broken }) {
        this.#pivot = pivot;
        this.#entry = entry;
        this.#hook = hook;
        this.#broken = broken;
    }
    #pivot = null;
    #entry = null;
    get shoulderReady() {
        const a = this.player,
            b = this.opponent;
        return (
            !!this.#pivot &&
            !this.#pivot.dir &&
            a.turnProgress >= 0.9 &&
            !!(a.holds.left || a.holds.right) &&
            a.root.distanceTo(b.root) < 0.72 &&
            this.#pivot.support !== null &&
            this.time - this.#pivot.support < 0.16 &&
            a.bodies[1].translation().y - a.hipHeight() < 0.227 &&
            a.upright() &&
            !b.recovering &&
            !b.onMat
        );
    }
    get throwDirection() {
        return this.#entry?.clone();
    }
    #hook = null;
    #broken = null;
    get blockDirection() {
        return this.#hook?.direction.clone() ?? null;
    }
    get hooked() {
        return !!this.#hook;
    }

    prepare(playerCommand, controls) {
        if (
            !controls.turn ||
            this.player.recovering ||
            playerCommand.hook ||
            controls.aim.left ||
            controls.aim.right ||
            this.player.kicking
        ) {
            this.#entry = null;
            this.#pivot = null;
        } else if (this.player.turnProgress < 0.55) {
            this.#entry ??= this.player.root.clone().sub(this.opponent.root).normalize();
        } else if (!this.#entry) this.#pivot = null;
        else {
            this.#pivot ??= { start: this.time, support: null };
            if (this.player.grounded()) this.#pivot.support = this.time;
            controls.bend = clamp((this.time - this.#pivot.start) / 0.15, 0, 1);
            if (this.#pivot.dir) controls.pivotYaw = this.#pivot.yaw;
        }
    }
    apply(cmd) {
        this.#shoulder(cmd);
        this.#reap(cmd);
    }
    #shoulder(cmd) {
        const p = this.#pivot,
            a = this.player,
            b = this.opponent;
        if (!p || p.done) return;
        if (!p.dir) {
            if (!this.shoulderReady || !cmd.pull || cmd.pull.dot(this.#entry) < 0.23 || cmd.pull.length() < 0.5) return;
            p.yaw = a.yaw;
            p.dir = cmd.pull.clone().normalize();
            p.launch = this.time;
        }
        // Draw the jacket over the back, extend the knees, then follow through.
        // Limit the assist to the close exchange. Both bodies receive the reaction.
        const age = this.time - p.launch;
        if (age > 0.32 || a.root.distanceTo(b.root) > 1.18 || a.onMat || b.onMat || b.recovering) {
            p.done = true;
            return;
        }
        const hip = b.bodies[0],
            chest = b.bodies[1];
        const v = new Vector3().copy(hip.linvel()).lerp(chest.linvel(), 0.5);
        const dir = p.dir;
        const progress = b.root.clone().sub(a.root).dot(dir);
        const side = b.root.clone().sub(a.root).addScaledVector(dir, -progress);
        const target = dir
            .clone()
            .multiplyScalar(age < 0.12 ? 2.1 : 3.1)
            .addScaledVector(side, -6);
        target.y = age < 0.14 ? 3.2 : age < 0.22 ? 0.65 : -2.6;
        const impulse = target.sub(v).multiplyScalar(430).clampLength(0, 1850).multiplyScalar(DT);
        const rotation = dir
            .clone()
            .multiplyScalar(DT * clamp((chest.translation().y - hip.translation().y + 0.1) * 1800, 0, 520));
        hip.applyImpulse(impulse.clone().multiplyScalar(0.55).sub(rotation), true);
        chest.applyImpulseAtPoint(
            impulse.clone().multiplyScalar(0.45).add(rotation),
            new Vector3().copy(chest.translation()).add(new Vector3(0, 0.2, 0)),
            true,
        );
        a.bodies[0].applyImpulse(impulse.negate(), true);
        if (age > 0.09 && !b.grounded()) b.loseSupport();
    }
    #reap(cmd) {
        const a = this.player,
            b = this.opponent,
            r = cmd.reap;
        if (
            !r ||
            cmd.turn ||
            cmd.kick ||
            a.recovering ||
            b.recovering ||
            a.onMat ||
            b.onMat ||
            !a.upright() ||
            (!this.#hook && !b.upright())
        ) {
            this.#hook = null;
            return;
        }
        const foot = a.bodies[LEG[r.side] + 2],
            ankle = b.bodies[LEG[r.targetSide] + 2];
        const gap = new Vector3().copy(ankle.translation()).sub(foot.translation());
        if (this.#hook?.start !== r.start) this.#hook = null;
        const spare = b.footPosition(r.targetSide === 'right' ? 'left' : 'right');
        const stance = new Vector3().copy(ankle.translation()).sub(spare).setY(0);
        // An inside entry needs room between the legs. An outside entry
        // must reach around the shin rather than stick to its inner face.
        if (
            !this.#hook &&
            r.contact &&
            (r.inside
                ? stance.length() > 0.26 && gap.dot(stance) > 0
                : gap.dot(r.outside) < 0.05 && gap.dot(stance) < 0.05 * stance.length()) &&
            r.age > 0.11 &&
            foot.translation().y < 0.32 &&
            ankle.translation().y < 0.28 &&
            r.age < 0.85 &&
            this.#broken !== r.start &&
            gap.length() < 0.35
        ) {
            const outward = stance.normalize();
            const direction = r.forward
                .clone()
                .addScaledVector(outward, r.inside ? 0.48 : 0.82)
                .normalize();
            this.#hook = { start: r.start, rest: gap.clone(), active: false, direction, outward };
        }
        const hook = this.#hook;
        if (!hook) return;
        const error = gap.sub(hook.rest);
        if (error.length() > 0.32 || ankle.translation().y > 0.55) {
            this.#hook = null;
            this.#broken = r.start;
            return;
        }
        // Damped ankle tether. Rest separation is sampled at contact.
        const force = error
            .multiplyScalar(3600)
            .addScaledVector(new Vector3().copy(ankle.linvel()).sub(foot.linvel()), 95);
        // A sweep loads the ankle only. Entry assistance isn't a player push.
        const drive = (r.drive ?? new Vector3()).clone().multiplyScalar(1 / TUNING.walkSpeed);
        if (cmd.pull) drive.add(cmd.pull);
        drive.clampLength(0, 1);
        const push = clamp((drive.dot(hook.direction) - 0.42) / 0.58, 0, 1);
        // The unblocked foot can step under a push toward that foot.
        const cover = clamp(new Vector3().copy(spare).sub(b.root).setY(0).dot(drive) / 0.42, 0, 1);
        const load = (a.holds.left || a.holds.right) && a.grounded() ? push * (1 - 0.48 * cover) : 0;
        hook.active = load > 0.05;
        const center = new Vector3().copy(b.bodies[1].translation()).lerp(b.root, 0.5).setY(0);
        const margin = center.sub(spare).dot(drive);
        hook.tipping = load > 0.18 && (margin > 0 || b.hipHeight() < 0.74);
        const drag = r.drag.clone().setY(0).clampLength(0, 0.55);
        force.addScaledVector(drag, -580);
        if (hook.active) {
            // Hold the heel back from outside or open the stance from inside.
            // Chest pressure follows the explicit drive, never the foot drag.
            const block = r.inside
                ? hook.outward.clone().addScaledVector(r.forward, -0.3).normalize()
                : r.forward.clone().negate();
            force.addScaledVector(block, -770 * load);
            force.y -= 310 * load;
            const chest = b.bodies[1];
            const pressure = drive.clone().multiplyScalar(1550 * load * DT);
            chest.applyImpulseAtPoint(
                pressure,
                new Vector3().copy(chest.translation()).add(new Vector3(0, 0.34, 0)),
                true,
            );
            a.bodies[0].applyImpulse(pressure.negate(), true);
        }
        const impulse = force.clampLength(0, 2200).multiplyScalar(DT);
        foot.applyImpulse(impulse, true);
        ankle.applyImpulse(impulse.negate(), true);
    }
}

export class JudoMatch {
    #seats = [new JudoSeat(this, 0), new JudoSeat(this, 1)];
    seat(index) {
        return this.#seats[index];
    }
    get world() {
        return this.#world;
    }
    get shoulderReady() {
        return this.seat(0).shoulderReady;
    }
    get throwDirection() {
        return this.seat(0).throwDirection;
    }
    get blockDirection() {
        return this.seat(0).blockDirection;
    }
    get hooked() {
        return this.seat(0).hooked;
    }

    #world;
    #floor;
    #player;
    #opponent;
    #ai = new JudoOpponent();
    #opponentMode;
    #links = [];
    #impact = [0, 0];
    #contactImpulse = 0;
    #footImpulse = 0;
    #lastContact = -Infinity;
    #landings = [null, null];
    #gripWeight = 0;
    #time = 0;

    #ippons = [0, 0];
    gripped = false;
    lastEvent = '';

    constructor({ opponentMode = 'ai' } = {}) {
        this.#opponentMode = opponentMode;
        this.#world = new RAPIER.World(new Vector3(0, -9.81, 0));
        this.#world.timestep = DT;
        this.#floor = this.#world.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.05, 8)
                .setFriction(0.2)
                .setTranslation(0, -0.05, 0)
                .setCollisionGroups(0x20005),
        );
        // Tatami boundary walls keep the scramble in frame.
        for (const sign of [-1, 1]) {
            this.#world.createCollider(
                RAPIER.ColliderDesc.cuboid(0.12, 3, 4)
                    .setTranslation(sign * 3.4, 3, 0)
                    .setCollisionGroups(0x20005),
            );
            this.#world.createCollider(
                RAPIER.ColliderDesc.cuboid(4, 3, 0.12)
                    .setTranslation(0, 3, sign * 3.4)
                    .setCollisionGroups(0x20005),
            );
        }
        this.#player = new JudoAthlete({
            world: this.#world,
            floor: this.#floor,
            startX: -0.85,
            facing: 0,
            groups: () => 0x10006,
        });
        this.#opponent = new JudoAthlete({
            world: this.#world,
            floor: this.#floor,
            startX: 0.85,
            facing: Math.PI,
            groups: () => 0x40003,
        });
        this.#links = this.#gripPairs();
    }

    get player() {
        return this.#player;
    }
    get opponent() {
        return this.#opponent;
    }
    get time() {
        return this.#time;
    }

    reset() {
        // Rebuild bodies in place: simplest reliable quick reset.
        const fresh = new JudoMatch({ opponentMode: this.#opponentMode });
        for (const seat of this.#seats) seat.restore({ pivot: null, entry: null, hook: null, broken: null });
        this.#world.free();
        this.#time = 0;
        this.#world = fresh.#world;
        this.#floor = fresh.#floor;
        this.#player = fresh.#player;
        this.#opponent = fresh.#opponent;
        this.#ai = new JudoOpponent();
        this.#links = this.#gripPairs();
        this.gripped = false;
        this.#lastContact = -Infinity;
        this.#landings.fill(null);
        this.#impact.fill(0);
        this.#contactImpulse = 0;
        this.#footImpulse = 0;
        this.#gripWeight = 0;

        this.#ippons.fill(0);
        this.lastEvent = 'reset';
    }

    #gripPairs() {
        // Right hand takes the lapel, left hand takes the sleeve, both ways.
        return [
            { from: this.#player, hand: 'right', to: this.#opponent, anchor: 'lapel' },
            { from: this.#player, hand: 'left', to: this.#opponent, anchor: 'right' },
            { from: this.#opponent, hand: 'right', to: this.#player, anchor: 'lapel' },
            { from: this.#opponent, hand: 'left', to: this.#player, anchor: 'right' },
        ];
    }

    gripSegment(index) {
        const { from, to, hand, anchor } = this.#links[index];
        return [from.handPosition(hand), to.anchorPoint(anchor, from.gripDepth[hand]).world];
    }

    #clothJoint(palm, target, rest) {
        const joint = RAPIER.JointData.spring(
            rest,
            TUNING.gripStiffness,
            TUNING.gripDamping,
            { x: 0, y: 0, z: 0 },
            target.local,
        );
        return this.#world.createImpulseJoint(joint, palm, target.body, true);
    }

    #updateHands() {
        const a = this.#player,
            b = this.#opponent;
        const distance = a.root.distanceTo(b.root);
        const standing = a.upright() && b.upright() && !a.onMat && !b.onMat && !a.recovering && !b.recovering;
        const canCatch = standing && a.grounded() && b.grounded();
        const reach = standing ? clamp((1.5 - distance) / 0.55, 0, 1) : 0;
        this.#gripWeight += clamp(reach - this.#gripWeight, -DT * 4, DT * 4);
        for (const athlete of [a, b]) {
            athlete.gripTargets = {};
            athlete.reachWeight = this.#gripWeight;
        }
        for (const link of this.#links) {
            const owner = link.from === a ? 0 : 1;
            const self = this.seat(owner),
                foe = this.seat(owner ^ 1);
            const { from, to, hand, anchor } = link;
            const palm = from.bodies[ARM[hand] + 2];
            // Work along the cloth only while close and still in reach.
            // A step away loads the existing grip, it never unwinds the hold.
            let depth = from.gripDepth[hand];
            if (link.joint && canCatch && !from.kicking && !to.kicking) {
                const next = Math.min(depth + DT * TUNING.gripAdvance, clamp((0.85 - distance) / 0.4, 0, 1));
                if (next > depth) {
                    const ahead = to.anchorPoint(anchor, next);
                    if (ahead.world.distanceTo(palm.translation()) < TUNING.gripReach) {
                        depth = next;
                        if (link.joint.body2().handle !== ahead.body.handle) {
                            this.#world.removeImpulseJoint(link.joint, true);
                            link.joint = this.#clothJoint(palm, ahead, link.rest);
                        } else link.joint.setAnchor2(ahead.local);
                    }
                }
            }
            const target = to.anchorPoint(anchor, depth);
            from.gripTargets[hand] = target.world;
            const gap = target.world.distanceTo(palm.translation());
            const armVelocity = palm.linvel();
            const fabricVelocity = target.body.velocityAtPoint(target.world);
            const separating = new Vector3()
                .copy(armVelocity)
                .sub(fabricVelocity)
                .dot(new Vector3().copy(palm.translation()).sub(target.world).normalize());
            // Hooke's law plus damping estimates the tensile load at this
            // anchor. Only the Rapier joint transmits it to the cloth.
            const tension = link.joint ? TUNING.gripStiffness * (gap - link.rest) + TUNING.gripDamping * separating : 0;
            if (link.joint) {
                if (
                    foe.throwing ||
                    self.released ||
                    tension > TUNING.gripStrength * (self.turning ? 1.2 : 1) ||
                    from.onMat ||
                    to.onMat ||
                    from.recovering ||
                    to.recovering
                ) {
                    this.#world.removeImpulseJoint(link.joint, true);
                    link.joint = null;
                    link.retract = true;
                    this.lastEvent = 'grip-break';
                }
            } else if (link.retract) {
                const chest = from.bodies[1];
                const home = new Vector3(0.19, 0, hand === 'right' ? 0.21 : -0.21)
                    .applyQuaternion(new Quaternion().copy(chest.rotation()))
                    .add(chest.translation());
                from.gripTargets[hand] = home;
                if (home.distanceTo(palm.translation()) < 0.18 || !standing) link.retract = false;
            } else if (
                !self.throwing &&
                !foe.throwing &&
                canCatch &&
                gap < TUNING.gripReach &&
                separating <= 0 &&
                palm.collider(0).contactCollider(target.body.collider(0), TUNING.fingerReach)
            ) {
                link.rest = gap;
                link.joint = this.#clothJoint(palm, target, link.rest);
                this.lastEvent = 'grip';
            }
            link.tension = link.joint ? Math.max(0, tension) : 0;
            from.holds[hand] = !!link.joint;
            from.gripDepth[hand] = link.joint ? depth : 0;
        }
        this.gripped = this.#links.some((link) => link.joint);
    }
    #contacts(athletes, incoming) {
        this.#contactImpulse = 0;
        this.#footImpulse = 0;
        // Diagnostics only. Read the normal impulses after the solver;
        // none of these values is reapplied to either athlete.
        for (const [index, body] of this.#player.bodies.entries()) {
            const c = body.collider(0);
            this.#world.contactPairsWith(c, (other) => {
                if (other.collisionGroups() >>> 16 !== 4) return;
                const impulse = normalImpulse(this.#world, c, other);
                this.#contactImpulse += impulse;
                if (index === 5 || index === 8) this.#footImpulse += impulse;
            });
        }
        if (this.#links.some((link) => link.tension > 0) || this.#contactImpulse > 0) this.#lastContact = this.#time;
        for (const [seat, athlete] of athletes.entries()) {
            const trunk = athlete.bodies[1];
            const impulse = normalImpulse(this.#world, trunk.collider(0), this.#floor);
            this.#impact[seat] = impulse;
            const head = normalImpulse(this.#world, athlete.bodies[2].collider(0), this.#floor);
            const hips = normalImpulse(this.#world, athlete.bodies[0].collider(0), this.#floor);
            // Once down, brief bounces belong to the same landing.
            athlete.onMat = !!(impulse || hips || head) || (athlete.onMat && !athlete.upright());
            // One landing can span several solver ticks. Accumulate only
            // the opening shock, not the resting weight on the tatami.
            if (athlete.upright() && !athlete.recovering) this.#landings[seat] = null;
            let landing = this.#landings[seat];
            if (!landing) {
                const headFirst = !impulse && head > 0;
                const seated = hips > 0;
                if (!impulse && !headFirst && !seated) continue;
                landing = { at: this.#time, total: 0, closed: headFirst || this.#time - this.#lastContact > 0.65 };
                this.#landings[seat] = landing;
            }
            if (landing.closed || this.#time - landing.at > 0.075 || !impulse) continue;
            const back = new Vector3(1, 0, 0).applyQuaternion(trunk.rotation()).y;
            if (back < 0.6) {
                landing.closed = true;
                continue;
            }
            // Exclude resting load and any sustained push into the floor.
            // At most the torso's incoming normal momentum can be stopped.
            landing.available ??= Math.max(0, incoming[seat]) * trunk.mass();
            landing.total = Math.min(landing.available, landing.total + impulse);
            if (landing.total >= TUNING.ipponImpulse && athletes[1 - seat].upright()) {
                this.#ippons[1 - seat]++;
                landing.closed = true;
                this.lastEvent = 'ippon';
            }
        }
    }

    // Both input streams steer only their own bodies. The solver handles
    // all exchanges between athletes, including the four independent grips.
    step(playerCommand, opponentCommand) {
        this.#time += DT;
        this.#updateHands();
        const athletes = [this.#player, this.#opponent];
        const controls = this.#player.motionCommand(playerCommand);
        const other = opponentCommand
            ? this.#opponent.motionCommand(opponentCommand)
            : this.#opponentMode === 'ai'
              ? this.#ai.command(this.#opponent, this.#player, this.gripped)
              : this.#opponent.motionCommand({ move: new Vector3() });
        const [first, second] = this.#seats;
        first.prepare(playerCommand, controls);
        if (opponentCommand) second.prepare(opponentCommand, other);
        const a = this.#player.prepare({ ...controls, constrained: second.tipping, face: this.#opponent.root });
        const b = this.#opponent.prepare({ ...other, constrained: first.tipping, face: this.#player.root });
        first.apply(playerCommand);
        if (opponentCommand) second.apply(opponentCommand);
        const incoming = athletes.map((a) => -a.bodies[1].linvel().y);
        this.#world.step();
        this.#contacts(athletes, incoming);
        this.#player.finish(a);
        this.#opponent.finish(b);
        return this.snapshot();
    }

    // The online adapter serializes this metadata immediately alongside
    // world.takeSnapshot(). Joint handles are Rapier ids, including 0.
    capture() {
        return {
            athletes: [this.#player.capture(), this.#opponent.capture()],
            seats: this.#seats.map((seat) => seat.capture()),
            links: this.#links.map((link) => ({
                joint: link.joint?.handle ?? null,
                rest: link.rest,
                retract: link.retract,
                tension: link.tension,
            })),
            time: this.#time,
            impact: this.#impact,
            contactImpulse: this.#contactImpulse,
            footImpulse: this.#footImpulse,
            lastContact: Number.isFinite(this.#lastContact) ? this.#lastContact : null,
            landings: this.#landings,
            gripWeight: this.#gripWeight,
            ippons: this.#ippons,
            gripped: this.gripped,
            lastEvent: this.lastEvent,
        };
    }
    restore(physicsBytes, state) {
        const old = this.#world;
        this.#world = RAPIER.World.restoreSnapshot(physicsBytes);
        this.#floor = this.#world.getCollider(this.#floor.handle);
        this.#seats.forEach((seat, i) => {
            seat.player.restore(this.#world, state.athletes[i]);
            seat.restore(state.seats[i]);
        });
        this.#links = this.#gripPairs().map((pair, i) => {
            const { joint, ...metadata } = state.links[i];
            return { ...pair, ...metadata, joint: joint === null ? null : this.#world.getImpulseJoint(joint) };
        });
        this.#time = state.time;
        this.#impact = state.impact;
        this.#contactImpulse = state.contactImpulse;
        this.#footImpulse = state.footImpulse;
        this.#lastContact = state.lastContact ?? -Infinity;
        this.#landings = state.landings;
        this.#gripWeight = state.gripWeight;
        this.#ippons = state.ippons;
        this.gripped = state.gripped;
        this.lastEvent = state.lastEvent;
        old.free();
    }
    snapshot() {
        return {
            time: this.#time,
            gripped: this.gripped,
            hooked: this.hooked,
            reaping: this.seat(0).reaping,
            gripWeight: this.#gripWeight,
            event: this.lastEvent,
            ippons: this.#ippons[0],
            opponentIppons: this.#ippons[1],
            playerGrip: this.#player.holds.left || this.#player.holds.right,
            opponentGrip: this.#opponent.holds.left || this.#opponent.holds.right,
            depths: this.#links.map(({ from, hand }) => from.gripDepth[hand]),
            grips: this.#links.map((link) => !!link.joint),
            tensions: this.#links.map((link) => link.tension ?? 0),
            gripCount: this.#links.filter((link) => link.joint).length,
            contactImpulse: this.#contactImpulse,
            footImpulse: this.#footImpulse,
            impact: [...this.#impact],
            landingImpulse: this.#landings.map((landing) => landing?.total ?? 0),
            support: [this.#player.supportImpulse, this.#opponent.supportImpulse],
            player: this.#player.snapshot(),
            opponent: this.#opponent.snapshot(),
        };
    }
}
