// BLOOM Judo mockup simulation.
//
// This layer reuses the taekwondo athlete exactly as built: PhysicalRig
// (Rapier bodies + spherical joints + impulse servo motors), RigPose
// channels, the trained footwork networks (drive / stride / plant) and the
// reaction network from controller.json, and the Recovery get-up policy.
// Movement, foot targets and grip springs act on the same bodies.
// Falling, bracing, countering and scrambling are physics outcomes.
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion, Matrix3 } from 'three';
import { createMotionNetwork } from '../../sdk/motion-matching.js';
import { RigPose, PhysicalRig, NeckPoseProjection, HEIGHT, HZ, READY } from '../rig.js';
import { Recovery } from '../dojang/recovery.js';
import brain from '../controller.json' with { type: 'json' };

export { READY, HZ };
const DT = 1 / HZ;
const UP = new Vector3(0, 1, 0);
const DRIVE = createMotionNetwork(brain.footwork.drive, 5, 2);
const STRIDE = createMotionNetwork(brain.footwork.stride, 7, 7);
const PLANT = createMotionNetwork(brain.reaction.plant, 5, 1);
const REACTION = createMotionNetwork(brain.reaction.reaction, 4, 3);
const REST = [0.18, -0.89, 0.155, 0.1, 0, 0, 0, 0, 0, 0.35];
const MOVE_SPEED = 2.75;

export const TUNING = Object.freeze({
    walkSpeed: 1.85,
    gripSpeed: 1.85,
    liftRate: 5.2, // foot lift ease per second
    stepReach: 0.48,
    raisedReach: 0.96,
    aimHeight: 1.1,
    reapStep: 0.19, // return the reaping foot to the gait
    kickRise: 0.23,
    kickDuration: 0.55,
    gripRange: 1.08,
    gripBreak: 1.45,
    gripStiffness: 1900,
    gripDamping: 110,
    gripRest: 0.14,
    traction: 11,
    stepCapture: 0.09, // balance stepping toward the fall direction
});

// Give the leg more horizontal room as the ankle comes up. The rig's
// two-bone solver still limits the actual reach from the moving hip.
export function footReach(y) {
    const height = clamp((y - 0.065) / 0.58, 0, 1);
    return TUNING.stepReach + (TUNING.raisedReach - TUNING.stepReach) * height * (2 - height);
}

// Same motor family as the taekwondo ACTIVE_RIG, with stronger arms/hands
// for holding a grip and stronger legs so a lifted foot can hook and sweep.
const JUDO_RIG = Object.freeze({
    core: PhysicalRig.motorProfile(17, 32, 0.2, 0.16, 0.3),
    neck: PhysicalRig.motorProfile(9, 16, 0.05, 0.045, 0.2),
    legs: PhysicalRig.motorProfile(24, 48, 0.3, 0.26, 1.1),
    arm: PhysicalRig.motorProfile(14, 26, 0.11, 0.09, 0.4),
    hand: PhysicalRig.motorProfile(11, 20, 0.08, 0.06, 0.3),
});
const SWING_RIG = Object.freeze({
    ...JUDO_RIG,
    core: PhysicalRig.motorProfile(26, 54, 0.32, 0.28, 1.1),
    legs: PhysicalRig.motorProfile(36, 74, 0.44, 0.4, 2.6),
});

// Part indices from RigPose.fromChannels (side = 1): right leg 3..5,
// left leg 6..8, right arm 9..11, left arm 12..14.
const LEG = { right: 3, left: 6 };
const ARM = { right: 9, left: 12 };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class JudoAthlete {
    #floor;
    #rig;
    #bodies;
    #recovery;
    #neckPose = new NeckPoseProjection();
    #root;
    #velocity = new Vector3();
    #yaw;
    #turn = 0;
    #turnSide = 1;
    #gait = 0;
    #clock = 0;
    #plants = [null, null];
    #base = null;
    #reference = [new Vector3(), new Vector3()];
    #feedbackTicks = 0;
    #mass;
    #lift = { left: 0, right: 0 };
    #control = { left: 0, right: 0 };
    #kick = null;
    #entry = null;
    #step = null;
    #reap = null;
    // Ignore the completed stroke until the pointer moves to a new mat point.
    #spent = null;
    get stepConsumed() {
        return !!this.#spent;
    }
    #resistance = 0;
    speedAlong(direction) {
        return this.momentum().dot(direction) / this.#mass;
    }
    get resistance() {
        return this.#resistance;
    }
    get turnProgress() {
        return this.#turn;
    }
    get plantSide() {
        if (this.#kick) return this.#kick.side === 'left' ? 'right' : 'left';
        return this.footPosition('left').y <= this.footPosition('right').y ? 'left' : 'right';
    }
    // A step needs time and a real foothold to take the slack out of the jacket.
    // Project motion on the line of the grip; stepping into the opponent
    // loads their hip instead of supplying a rearward brace.
    setStance(move, foe) {
        const line = this.#root.clone().sub(foe.root).setY(0).normalize();
        const support = this.#support();
        const away = move.dot(line);
        const side = Math.abs(move.x * line.z - move.z * line.x);
        const retreatSpeed = this.speedAlong(line);
        const planted = support.count === 2 && move.length() < 0.25 && Math.abs(retreatSpeed) < 0.35;
        const retreat = clamp((away + side * 0.8 - 1.24) / 0.65, 0, 1);
        const demand = planted ? 0.64 : retreat;
        const goal =
            this.gripped && support.count && !this.recovering && !this.#kick
                ? demand * (0.55 + 0.45 * support.margin) * (1 - this.#turn) * clamp(1 + retreatSpeed * 1.6, 0, 1)
                : 0;
        this.#resistance += clamp(goal - this.#resistance, -DT * 7, DT * 6);
        return { support, line, away, side };
    }
    get throwing() {
        return !!this.#entry && !this.#kick?.reap;
    }

    #aim = { left: null, right: null };
    #downTime = 0;
    #wasDown = false;
    falls = 0;
    // Grip anchor targets in world space, set by the match each tick.
    gripTargets = null;
    gripped = false;
    reachWeight = 0;

    constructor({ world, floor, startX, facing = 0, groups }) {
        this.#floor = floor;
        this.#root = new Vector3(startX, 0, 0);
        this.#yaw = facing;
        const start = RigPose.fromChannels(REST, 1);
        const rot = new Quaternion().setFromAxisAngle(UP, facing);
        for (const p of start) {
            p.center.applyQuaternion(rot).add(this.#root);
            p.anchor.applyQuaternion(rot).add(this.#root);
            p.rotation.premultiply(rot);
        }
        this.#rig = new PhysicalRig(world, start, true, groups);
        this.#bodies = this.#rig.bodies;
        this.#mass = this.#bodies.reduce((sum, b) => sum + b.mass(), 0);
        this.#recovery = new Recovery(
            {
                anchor: (x, z) => this.#root.set(x, 0, z),
                distance: (x, z) => Math.hypot(x - this.#root.x, z - this.#root.z),
            },
            this.#bodies,
            floor,
            undefined,
            HZ,
        );
    }

    get bodies() {
        return this.#bodies;
    }
    get root() {
        return this.#root;
    }
    get yaw() {
        return this.#yaw;
    }
    get lift() {
        return this.#lift;
    }
    get recovering() {
        return Boolean(this.#recovery.mode);
    }
    get down() {
        return this.#wasDown;
    }
    hipHeight() {
        return this.#bodies[0].translation().y;
    }
    upright() {
        const hip = this.#bodies[0].translation();
        const chest = this.#bodies[1].translation();
        return hip.y > 0.55 && chest.y - hip.y > 0.04;
    }
    footPosition(side) {
        return this.#bodies[LEG[side] + 2].translation();
    }
    handPosition(side) {
        return this.#bodies[ARM[side] + 2].translation();
    }
    // World point of a grip anchor on this athlete: lapel on the torso or
    // sleeve on the upper arm, in the body's own frame.
    anchorPoint(kind) {
        const body = kind === 'lapel' ? this.#bodies[1] : this.#bodies[ARM[kind] ?? 9];
        const local =
            kind === 'lapel' ? new Vector3(0.17, 0.16, 0.02) : new Vector3(0.02, 0.1, kind === 'left' ? -0.05 : 0.05);
        return {
            body,
            local,
            world: local.clone().applyQuaternion(new Quaternion().copy(body.rotation())).add(body.translation()),
        };
    }
    // Distance from the projected mass centre to the segment between
    // planted feet. A foot in the air cannot brace a push or stop a pull.
    #support() {
        const feet = [5, 8]
            .map((i) => this.#bodies[i])
            .filter((b) => b.translation().y < 0.22 && this.#floor.contactCollider(b.collider(0), 0.035));
        if (!feet.length) return { count: 0, margin: 0 };
        const com = new Vector3();
        for (const body of this.#bodies) com.addScaledVector(body.translation(), body.mass());
        com.divideScalar(this.#mass).setY(0);
        const nearest = new Vector3().copy(feet[0].translation()).setY(0);
        if (feet.length === 2) {
            const span = new Vector3().copy(feet[1].translation()).setY(0).sub(nearest);
            nearest.addScaledVector(
                span,
                clamp(com.clone().sub(nearest).dot(span) / Math.max(1e-6, span.lengthSq()), 0, 1),
            );
        }
        return { count: feet.length, margin: clamp(1.25 - com.distanceTo(nearest) * 3, 0, 1) };
    }
    momentum() {
        const m = new Vector3();
        for (const b of this.#bodies) m.addScaledVector(b.linvel(), b.mass());
        return m.setY(0);
    }

    #feedback(axis) {
        const p = this.#bodies[0];
        const c = this.#bodies[1];
        const x = clamp(p.translation()[axis] - this.#reference[0][axis], -0.26, 0.26);
        const y = clamp(c.translation()[axis] - this.#reference[1][axis], -0.31, 0.31);
        const d = clamp(c.linvel()[axis] - this.#velocity[axis], -7, 7);
        return REACTION([x, y, d, 0]);
    }

    // Launch from the physical foot even if contact blocked the aimed position.
    groundCommand({ move, turn, aim, kick }) {
        const targets = {};
        const lift = { left: false, right: false };
        if (this.recovering || this.down) {
            this.#spent = null;
            this.#entry = null;
            this.#kick = null;
            return { move, turn, lift, aim: targets };
        }
        if (this.#spent && !aim?.[this.#spent.side]) this.#spent = null;
        for (const side of ['left', 'right']) {
            const point = aim?.[side];
            if (this.#spent?.side === side && point) {
                if (point.distanceTo(this.#spent.point) < 0.06) continue;
                this.#spent = null;
            }
            if (this.#reap?.side === side && this.#reap.elapsed >= TUNING.reapStep && point) {
                this.#spent = { side, point: point.clone() };
                continue;
            }
            if (!point) continue;
            targets[side] = point
                .clone()
                .sub(this.#root)
                .setY(0)
                .clampLength(0, footReach(point.y))
                .add(this.#root)
                .setY(clamp(point.y, 0.065, TUNING.aimHeight));
        }
        if (!this.#kick && (kick === 'left' || kick === 'right')) {
            const foot = this.#bodies[LEG[kick] + 2];
            const origin = new Vector3().copy(foot.translation());
            this.#kick = { side: kick, origin, elapsed: 0, raised: this.#control[kick] > 0 && origin.y > 0.18 };
            if (this.gripped) {
                const forward = new Vector3(1, 0, 0).applyQuaternion(this.#bodies[0].rotation()).setY(0).normalize();
                const plant = this.#bodies[LEG[kick === 'left' ? 'right' : 'left'] + 2];
                const brace = this.#floor.contactCollider(plant.collider(0), 0.035);
                const load = clamp(
                    (this.gripTargets.right.distanceTo(this.#bodies[0].translation()) - 0.46) / 0.6,
                    0,
                    1,
                );
                this.#entry = {
                    forward,
                    side: kick,
                    plant,
                    effort: 0,
                    resistance: 0,
                    power: Math.max(0.12, this.#turn) * (brace ? 1 : 0.15) * (1 - 0.4 * load),
                };
            }
            // The supporting hip takes the opposite impulse.
            foot.applyImpulse(new Vector3(0, 5, 0), true);
            this.#bodies[0].applyImpulse(new Vector3(0, -5, 0), true);
        }
        if (this.#kick) {
            const { side, origin, elapsed } = this.#kick;
            const phase =
                elapsed < TUNING.kickRise
                    ? elapsed / TUNING.kickRise
                    : (TUNING.kickDuration - elapsed) / (TUNING.kickDuration - TUNING.kickRise);
            const height = Math.sin((phase * Math.PI) / 2);
            // A raised foot starts its upswing here, without first dropping
            // back to the mat. Keep the ground launch unchanged.
            const start = this.#kick.raised && elapsed < TUNING.kickRise ? origin.y : 0.065;
            const peak = this.#kick.raised ? Math.max(1.045, Math.min(1.53, origin.y + 0.65)) : 1.045;
            targets[side] = origin.clone().setY(start + height * (peak - start));
            if (this.#kick.reap) {
                // Curl around the ankle instead of lifting straight through it.
                const arc = clamp(elapsed / 0.18, 0, 1);
                targets[side] = origin
                    .clone()
                    .addScaledVector(this.#kick.reap, arc * 0.48)
                    .setY(0.065 + Math.sin(Math.PI * arc) * 0.11);
            }
            if (this.#kick.reap && elapsed > 0.15) {
                targets[side].lerp(
                    this.#root.clone().addScaledVector(this.#velocity, 0.16).setY(0.065),
                    clamp((elapsed - 0.15) / 0.12, 0, 1),
                );
            } else if (this.#entry && elapsed > TUNING.kickRise) {
                const follow = clamp((elapsed - TUNING.kickRise) / 0.24, 0, 1);
                targets[side].lerp(this.#root.clone().addScaledVector(this.#velocity, 0.18).setY(0.065), follow);
            }
            lift[side] = !this.#kick.reap;
            this.#kick.elapsed += DT;
            if (this.#kick.elapsed >= TUNING.kickDuration) {
                this.#kick = null;
                this.#entry = null;
            }
        }
        return { move, turn, lift, aim: targets, mat: aim };
    }

    // Movement and foot targets are world-space for both athletes.
    prepare(command) {
        this.#clock += DT;
        const hip = this.#bodies[0].translation();
        this.#root.x = hip.x;
        this.#root.z = hip.z;
        this.#root.y = 0;

        // A judoka can stand with flexed knees below the dojang's upright
        // height. Use the same support contacts that authorize locomotion.
        const standing =
            this.recovering &&
            command.support.count > 0 &&
            hip.y > 0.75 &&
            this.#bodies[1].translation().y - hip.y > 0.15;
        // Finish the sweep by stepping under the moving pelvis instead of
        // leaving the reaping foot stretched behind the advancing body.
        if (this.#reap && this.#reap.elapsed > 0.1) {
            const target = command.aim[this.#reap.side];
            if (target)
                target.lerp(
                    this.#root.clone().addScaledVector(this.#velocity, 0.14).setY(0.075),
                    clamp((this.#reap.elapsed - 0.1) / 0.08, 0, 1),
                );
        }
        const assist = this.#recovery.update(standing);
        if (this.#recovery.passive()) {
            this.#recovery.coast();
            this.#control.left = this.#control.right = 0;
            this.#lift.left = Math.max(0, this.#lift.left - DT * 3);
            this.#lift.right = Math.max(0, this.#lift.right - DT * 3);
            return { passive: true };
        }

        // Choose a pivot on entry, then keep that side through the return.
        // Movement stays in world space even while our back faces the opponent.
        const toFoe = command.face.clone().sub(this.#root).setY(0);
        if (toFoe.lengthSq() > 1e-6 && !this.#entry) {
            const want = Math.atan2(-toFoe.z, toFoe.x);
            this.#yaw += clamp(wrapAngle(want - this.#yaw), -4.5 * DT, 4.5 * DT);
        }
        const age = this.#kick?.elapsed ?? 0;
        const entry = this.#entry;
        const drive = entry ? entry.power * Math.sin(Math.PI * clamp(age / 0.38, 0, 1)) : 0;
        const turning =
            ((command.turn && this.gripped) || (entry && age < 0.36 && this.#turn > 0.5)) && !this.#recovery.mode;
        if (turning && !this.#turn) {
            const cross = toFoe.z * command.move.x - toFoe.x * command.move.z;
            this.#turnSide = Math.abs(cross) > 0.1 ? Math.sign(cross) : command.aim.left ? -1 : 1;
        }
        this.#turn += clamp((turning ? 1 : 0) - this.#turn, -DT * 2.5, DT * 2.5);
        const turn = this.#turn ** 2 * (3 - 2 * this.#turn);
        const heading = this.#yaw + this.#turnSide * turn * Math.PI;

        // Placing the foot takes over the stride without triggering the
        // raised-leg pose, attack motors or the opponent’s evasive response.
        for (const side of ['left', 'right']) {
            const target = command.lift[side] && !this.#recovery.mode ? 1 : 0;
            const rate = TUNING.liftRate * DT;
            this.#lift[side] += clamp(target - this.#lift[side], -rate, rate);
            const controlled = command.aim[side] && !this.#recovery.mode ? 1 : 0;
            this.#control[side] += clamp(controlled - this.#control[side], -rate, rate);
        }
        const lifted = Math.max(this.#lift.left, this.#lift.right);
        const support = command.support;

        // Locomotion: desired velocity through the trained drive network,
        // as in taekwondo. Traction depends on actual foot contacts.
        const hipVel = new Vector3().copy(this.#bodies[0].linvel()).setY(0);
        const chestNow = this.#bodies[1].translation();
        const tilt = Math.hypot(chestNow.x - hip.x, chestNow.z - hip.z);
        const authority = clamp(1.15 - tilt * 1.6, 0.25, 1);
        const want = assist
            ? new Vector3()
            : command.move
                  .clone()
                  .setY(0)
                  .multiplyScalar(authority)
                  .addScaledVector(hipVel, 1 - authority);
        if (this.#reap && this.#reap.elapsed > TUNING.reapStep) {
            const advancing = want.dot(this.#reap.forward);
            if (advancing > 0) want.addScaledVector(this.#reap.forward, -advancing * 0.8);
        }
        const run = clamp(Math.hypot(this.#velocity.x, this.#velocity.z) / MOVE_SPEED, 0, 1);
        const accelerate = (error) => {
            if (Math.abs(error) < 0.01) return error;
            const dv = DRIVE([error, 0, 0, run, 0])[0];
            return clamp(dv, Math.min(0, error), Math.max(0, error));
        };
        this.#velocity.x += accelerate(want.x - this.#velocity.x);
        this.#velocity.z += accelerate(want.z - this.#velocity.z);
        const walk = Math.hypot(this.#velocity.x, this.#velocity.z);
        this.#gait += walk * DT * 6.7;

        const fx = this.#feedbackTicks > 0 ? this.#feedback('x') : [0, 0, 0];
        const fz = this.#feedbackTicks > 0 ? this.#feedback('z') : [0, 0, 0];

        const channels = REST.slice();
        const sway = Math.sin(this.#clock * 4.4) * (1 - run) + Math.sin(this.#gait) * run;
        channels[3] += 0.05 * sway + lifted * 0.06;
        channels[4] += 0.1 * sway;
        channels[9] += 0.06 * sway;
        channels[3] += this.#recovery.lean;

        const origin = this.#root.clone().addScaledVector(this.#velocity.clone().setY(0), 0.025);
        if (!this.#base) this.#base = origin.clone();
        const baseDelta = origin.clone().sub(this.#base).setY(0);
        // Keep a free stride under the pelvis when the jacket lets go.
        const baseStep = ((this.gripped && !this.#reap) || baseDelta.length() < 0.18 ? 1.3 : MOVE_SPEED) * DT;
        if (baseDelta.length() > baseStep) baseDelta.setLength(baseStep);
        this.#base.add(baseDelta);
        origin.x = this.#base.x;
        origin.z = this.#base.z;
        const rot = new Quaternion().setFromAxisAngle(UP, heading);
        const local = rot.clone().invert();
        const moveLocal = this.#velocity.clone().setY(0).applyQuaternion(local);
        // Balance stepping: stance centre shifts toward where the body is
        // actually travelling beyond the commanded velocity (capture point).
        const drift = new Vector3().copy(this.#bodies[0].linvel()).setY(0).sub(this.#velocity.clone().setY(0));
        const capture = drift.multiplyScalar(TUNING.stepCapture).applyQuaternion(local);
        capture.x = clamp(capture.x, -0.3, 0.3);
        capture.z = clamp(capture.z, -0.3, 0.3);

        // Move the torso into the step; the stance catches up underneath.
        const shift = moveLocal.clone().multiplyScalar(0.105);
        channels[3] -= shift.x + turn * 0.48 + drive * 0.93;
        channels[4] += drive * this.#turnSide * 0.95;
        const steps = [1, -1].map((sign) =>
            STRIDE([
                sign * Math.sin(this.#gait),
                sign * Math.cos(this.#gait),
                moveLocal.x / MOVE_SPEED,
                moveLocal.z / MOVE_SPEED,
                walk / MOVE_SPEED,
                0,
                0,
            ]),
        );
        // Bend to enter, extend the supporting leg as the other foot rises.
        const rise = clamp(Math.max(command.aim?.left?.y ?? 0, command.aim?.right?.y ?? 0), 0, 1) * lifted;
        const drop = clamp(steps[0][5], 0, 0.1) + turn * 0.12 * (1 - rise) * (entry ? 0.35 : 1);

        const sink = clamp(hip.y - HEIGHT, -0.55, 0) * 0.65;
        const parts = RigPose.fromChannels(channels, 1, 0.5, (ankle, sign) => {
            const index = sign === 1 ? 0 : 1;
            const side = sign === 1 ? 'right' : 'left';
            const [sx, sz, liftStep] = steps[index];
            const stance = new Vector3(
                0.135 * sign + sx + capture.x,
                0.065 + Math.max(0, liftStep) + drop,
                0.158 * sign + sz + capture.z,
            );
            const goal = stance.clone().applyQuaternion(rot).add(origin);
            const delta = (this.#plants[index] ?? goal).clone().sub(goal);
            const retain = (d) => {
                const q = [steps[index][4], run, 0, 0, clamp(d, -0.24, 0.24)];
                const pos = PLANT(q)[0];
                q[4] *= -1;
                return (pos - PLANT(q)[0]) / 16;
            };
            const hold = new Vector3(retain(delta.x), 0, retain(delta.z));
            this.#plants[index] = goal.add(hold);
            stance.add(hold.applyQuaternion(local));
            stance.y += this.#recovery.mode === 'rise' ? this.#recovery.lowering : 0;
            stance.x += this.#recovery.footOffset;
            ankle.copy(stance);
            const blend = this.#control[side];
            if (blend > 0) {
                const target = command.aim?.[side];
                if (target) {
                    // Aim the foot center in rig space. Two-bone IK limits reach.
                    const goal = target.clone().sub(origin).applyQuaternion(local);
                    goal.x -= 0.09;
                    goal.y += 0.016 + drop + lifted * 0.03 - sink;
                    goal.z += sign * 0.04;
                    this.#aim[side] = goal;
                }
                const hook = this.#aim[side] ?? stance;
                hook.y = Math.max(0.05, hook.y);
                ankle.lerp(hook, blend * blend * (3 - 2 * blend));
            }
        });

        for (const p of parts) {
            p.center.applyQuaternion(rot).add(origin);
            p.center.y += sink;
            p.center.y -= 0.016 + drop + this.#recovery.lowering + lifted * 0.03;
            p.rotation.premultiply(rot);
        }
        const lean = shift.applyQuaternion(rot);
        parts[1].center.addScaledVector(lean, 0.5);
        parts[2].center.add(lean);
        this.#reference[0].copy(parts[0].center);
        this.#reference[1].copy(parts[1].center);
        if (this.#feedbackTicks > 0) {
            const shift = new Vector3(fx[0], 0, fz[0]).multiplyScalar(0.125);
            const brace = new Vector3(fx[1], 0, fz[1]).multiplyScalar(0.125);
            for (const [i, p] of parts.entries()) {
                if (i === 5 || i === 8) continue;
                p.center.add(shift);
                if (i === 1 || i === 2 || i >= 9) p.center.add(brace);
            }
        }

        // Arms reach for the grip anchors; the spring joints (match layer)
        // do the actual force transfer once the hands arrive.
        if (this.gripTargets && this.reachWeight > 0) {
            const pull = this.#velocity
                .clone()
                .setY(0)
                .multiplyScalar(this.gripped ? 0.12 : 0);
            for (const side of ['left', 'right']) {
                const base = ARM[side];
                const target = this.gripTargets[side].clone().add(pull);
                // Fold the arms forward over the shoulder as the hip enters.
                target.lerp(
                    origin
                        .clone()
                        .add(
                            new Vector3(
                                0.48 + rise * 0.2,
                                1.1 - rise * 0.24,
                                side === 'left' ? -0.26 : 0.26,
                            ).applyQuaternion(rot),
                        ),
                    turn,
                );
                if (entry) {
                    const sleeve = side === 'left';
                    target.addScaledVector(entry.forward, drive * (sleeve ? 0.48 : 0.3));
                    target.y -= drive * (sleeve ? 0.72 : 0.32);
                }
                const w = this.reachWeight;
                parts[base + 2].center.lerp(target, w);
                parts[base + 1].center.lerp(parts[base].center.clone().lerp(target, 0.55), w * 0.8);
            }
        }

        this.#recovery.adjust(parts);
        const before = this.momentum();
        const baseProfile = lifted > 0.4 ? SWING_RIG : JUDO_RIG;
        const saturation = clamp(1.12 - tilt * 1.9, 0.32, 1) * (0.18 + 0.82 * support.margin);
        const scaled = (profile) => ({
            ...profile,
            positionGain: profile.positionGain * saturation,
            rotationGain: profile.rotationGain * saturation,
            limit: profile.limit * saturation,
        });
        // With both feet clear, joints can tuck but cannot torque the
        // whole body against the world. Steer limbs in the pelvis frame.
        const floating =
            !support.count &&
            !this.#recovery.mode &&
            Math.min(this.#bodies[5].translation().y, this.#bodies[8].translation().y) > 0.12;
        if (floating) {
            const ref = parts[0].center.clone();
            const q = new Quaternion().copy(this.#bodies[0].rotation()).multiply(parts[0].rotation.clone().invert());
            for (const part of parts) {
                part.center.sub(ref).applyQuaternion(q).add(hip);
                part.rotation.premultiply(q);
            }
        }
        const chest = this.#bodies[1];
        // Bring the chin toward the chest on a back landing.
        const face = new Vector3(1, 0, 0).applyQuaternion(chest.rotation());
        const breakfall = face.y > 0.35 && chest.translation().y < 0.9 && chest.linvel().y < 0 && !this.#recovery.mode;
        if (breakfall) {
            const tuck = clamp((face.y - 0.35) * 2, 0, 1);
            parts[2].center.addScaledVector(face, 0.24 * tuck);
            parts[2].rotation
                .copy(chest.rotation())
                .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.86));
        }
        const flight = floating ? this.#flightFrame() : null;
        const motor = this.#rig.drive(parts, 0, new Vector3(Math.sin(heading), 0, Math.cos(heading)), {
            core: scaled(baseProfile.core),
            neck: breakfall ? PhysicalRig.motorProfile(28, 80, 0.25, 0.6, 1.2) : baseProfile.neck,
            legs: scaled(baseProfile.legs),
            arm: baseProfile.arm,
            hand: baseProfile.hand,
        });

        if (flight) flight();
        // In a clinch, carry some momentum into the next step instead of
        // cancelling the other athlete’s pull immediately.
        const traction = new Vector3();
        if (support.count && !this.#recovery.mode) {
            const supportFactor = (support.count === 2 ? 1 : 0.65) * (0.25 + 0.75 * support.margin);
            traction
                .copy(this.#velocity)
                .setY(0)
                .addScaledVector(before, -(this.gripped ? 0.62 : 1) / this.#mass)
                .multiplyScalar((this.gripped ? 6.5 : 13) * DT)
                .clampLength(0, TUNING.traction * supportFactor * DT)
                .multiplyScalar(this.#mass);
        }
        const correction = traction.sub(this.#recovery.mode === 'rise' ? motor.setY(0) : motor);
        for (const b of this.#bodies) {
            b.applyImpulse(correction.clone().multiplyScalar(b.mass() / this.#mass), true);
        }
        return { before, passive: false, entry, drive, age };
    }

    // Motor impulses cancel in translation via the rig correction. Cancel
    // their net orbital torque too, preserving spin while neither foot
    // supplies ground reaction. Angular change comes from external contacts.
    #flightFrame() {
        const center = new Vector3();
        for (const b of this.#bodies) center.addScaledVector(b.translation(), b.mass() / this.#mass);
        const r = this.#bodies.map((b) => new Vector3().copy(b.translation()).sub(center));
        const velocities = this.#bodies.map((b) => new Vector3().copy(b.linvel()));
        return () => {
            const inertia = new Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0);
            const delta = new Vector3();
            this.#bodies.forEach((b, i) => {
                const { x, y, z } = r[i],
                    m = b.mass(),
                    rr = r[i].lengthSq();
                const a = inertia.elements;
                a[0] += m * (rr - x * x);
                a[4] += m * (rr - y * y);
                a[8] += m * (rr - z * z);
                a[1] -= m * x * y;
                a[2] -= m * x * z;
                a[5] -= m * y * z;
                a[3] = a[1];
                a[6] = a[2];
                a[7] = a[5];
                delta.addScaledVector(new Vector3().crossVectors(r[i], velocities[i].sub(b.linvel())), m);
            });
            const spin = delta.applyMatrix3(inertia.invert());
            this.#bodies.forEach((b, i) => b.applyImpulse(spin.clone().cross(r[i]).multiplyScalar(b.mass()), true));
        };
    }
    // A planted ankle is a pivot. Drag the foot across it or lift the
    // hooked foot while driving the jacket over the opposite edge.
    #trackStep(command) {
        const last = this.#step;
        this.#step = null;
        const side = command.aim.left ? 'left' : command.aim.right ? 'right' : null;
        if (side && command.mat?.[side]?.y <= 0.16 && !this.#kick && !command.lift[side]) {
            const point = command.mat[side];
            const delta = last?.side === side ? point.clone().sub(last.point).setY(0) : new Vector3();
            // Pointer events are less frequent than the physics clock.
            const stroke =
                delta.length() > 0.003
                    ? delta
                    : last?.side === side
                      ? last.stroke.clone().multiplyScalar(0.8)
                      : new Vector3();
            this.#step = { side, point: point.clone(), stroke };
        }
        return last;
    }
    #catchAnkle(foe, forward, last) {
        const step = this.#step;
        const footSide = last.side;
        const leg = LEG[footSide];
        const foot = this.#bodies[leg + 2];
        const across = new Vector3(-forward.z, 0, forward.x);
        if (this.#control[footSide] <= 0.55 || this.#kick?.reap) return;
        const stroke = step?.side === footSide ? step.stroke : new Vector3();
        const lifting = this.#kick?.side === footSide && this.#kick.elapsed === DT;
        if (!lifting && stroke.length() < 0.003) return;
        for (const j of [5, 8]) {
            const ankle = foe.bodies[j];
            const delta = new Vector3().copy(foot.translation()).sub(ankle.translation());
            const flank = delta.dot(across);
            if (ankle.translation().y > 0.16 || delta.dot(forward) < -0.17 || Math.abs(flank) < 0.035) continue;
            const toward = stroke.dot(forward);
            const crosses = stroke.dot(across) * Math.sign(flank) <= -0.001;
            if (!lifting && (toward > 0.01 || (!crosses && toward > -0.004))) continue;
            if (!foot.collider(0).contactCollider(ankle.collider(0), 0.018)) continue;
            const sweep = forward
                .clone()
                .negate()
                .addScaledVector(across, -Math.sign(flank) * 0.85)
                .normalize();
            const opposite = foe.bodies[j === 5 ? 8 : 5];
            const outward = new Vector3().copy(ankle.translation()).sub(opposite.translation()).setY(0).normalize();
            const inside = delta.dot(outward) < 0;
            return { side: footSide, ankle, sweep, forward, inside, elapsed: 0, effort: 0 };
        }
    }
    reap(foe, command, stance, gripping) {
        if ((!gripping && !this.#reap) || this.recovering || this.#turn > 0.15 || foe.turnProgress > 0.15) {
            this.#reap = null;
            this.#step = null;
            return;
        }
        const last = this.#trackStep(command);
        if (!this.#reap && last) this.#reap = this.#catchAnkle(foe, stance.line.clone().negate(), last);
        const hook = this.#reap;
        if (!hook) return;
        const foot = this.#bodies[LEG[hook.side] + 2];
        const plant = this.#bodies[hook.side === 'right' ? 8 : 5];
        hook.elapsed += DT;
        if (hook.elapsed > 0.45) {
            this.#reap = null;
            return;
        }
        if (this.#kick && this.#kick.side === hook.side && (this.#kick.reap || hook.elapsed < TUNING.reapStep)) {
            this.#kick.reap = hook.sweep;
            if (this.#kick.elapsed > TUNING.reapStep) {
                this.#kick = null;
                this.#entry = null;
            }
        }
        if (!gripping || foe.recovering || hook.elapsed > 0.27 || !this.#floor.contactCollider(plant.collider(0), 0.04))
            return;
        const contact = foot.collider(0).contactCollider(hook.ankle.collider(0), 0.018);
        const load = clamp(-stance.away / 1.5, 0, 1) * (1 - 0.85 * foe.resistance);
        const power = (0.28 + 0.72 * load) * DT;
        if (contact) {
            const push = hook.sweep
                .clone()
                .setY(0.32)
                .multiplyScalar(1900 * power);
            hook.ankle.applyImpulseAtPoint(push, contact.point2, true);
            foot.applyImpulseAtPoint(push.negate(), contact.point1, true);
            hook.effort += push.length();
        }
        // Once the feet separate, only the hands can follow through.
        // Drive across the trapped heel on an outside reap and straight
        // back as an inside reap opens the stance.
        if (hook.effort > 0) {
            const anchor = foe.anchorPoint('lapel');
            if (anchor.world.distanceTo(this.handPosition('right')) < 0.45) {
                const push = hook.forward
                    .clone()
                    .addScaledVector(hook.sweep, hook.inside ? -0.2 : -0.75)
                    .setY(-0.08)
                    .multiplyScalar((hook.inside ? 1370 : 1020) * power * clamp(hook.effort / 22, 0, 1));
                anchor.body.applyImpulseAtPoint(push, anchor.world, true);
                this.#bodies[11].applyImpulse(push.negate().multiplyScalar(0.3), true);
            }
        }
        return hook;
    }
    // The reaping foot has to catch the loaded ankle. Sweep it away
    // while drawing the jacket in the opposite direction.
    hookSupport(foe, { entry, age }, stance) {
        if (!entry || age > 0.13 || this.#turn > 0.35 || foe.turnProgress < 0.55 || !stance.support.count) return;
        if (!this.#floor.contactCollider(entry.plant.collider(0), 0.035)) return;
        const ankle = foe.bodies[LEG[foe.plantSide] + 2];
        if (!this.#floor.contactCollider(ankle.collider(0), 0.035)) return;
        const foot = this.#bodies[LEG[entry.side] + 2];
        const contact = foot.collider(0).contactCollider(ankle.collider(0), 0.018);
        if (!contact) return;
        const sleeve = foe.anchorPoint('right');
        if (sleeve.world.distanceTo(this.handPosition('left')) > 0.45) return;
        const force = clamp(stance.away + stance.side * 0.7, 0, 1.6) * foe.turnProgress;
        const push = stance.line
            .clone()
            .multiplyScalar(-1)
            .setY(0.35)
            .multiplyScalar(force * DT * 850);
        ankle.applyImpulseAtPoint(push, contact.point2, true);
        foot.applyImpulseAtPoint(push.clone().negate(), contact.point1, true);
        const pull = push.clone().multiplyScalar(-0.72);
        sleeve.body.applyImpulseAtPoint(pull, sleeve.world, true);
        this.#bodies[14].applyImpulse(pull.clone().negate(), true);
        entry.effort += pull.length();
    }
    pullBack(foe, { away, side, support }, move) {
        if (!support.count || !this.#resistance || !foe.turnProgress || this.#turn) return;
        const exposed = clamp((foe.turnProgress - 0.45) / 0.48, 0, 1);
        const force = exposed * this.#resistance * clamp((away + side - 0.6) / 1.2, 0, 1);
        if (!force) return;
        const anchor = foe.anchorPoint('lapel');
        if (anchor.world.distanceTo(this.handPosition('right')) > 0.45) return;
        const pull = move
            .clone()
            .setY(0)
            .normalize()
            .setY(-0.3)
            .multiplyScalar(force * DT * 410);
        anchor.body.applyImpulseAtPoint(pull, anchor.world, true);
        this.#bodies[11].applyImpulse(pull.negate().multiplyScalar(0.45), true);
    }
    upwardSpeed() {
        return this.#bodies.reduce((sum, b) => sum + b.mass() * b.linvel().y, 0) / this.#mass;
    }
    driveThrow({ entry, drive, age }, foe, speed) {
        if (!entry || !this.gripped || !drive || this.#kick?.reap) return;
        // As soon as the lifting leg bears weight, preserve that leverage
        // through the follow-through. Airborne steering cannot undo takeoff.
        if (age < 0.13) entry.resistance = Math.max(entry.resistance, foe.resistance);
        const f = entry.forward;
        const lateral = new Vector3(-f.z, 0, f.x).multiplyScalar(this.#turnSide);
        // Stop adding lift when a rolling opponent has already cleared the hip.
        const pulse =
            drive *
            DT *
            clamp((0.31 - age) / 0.09, 0, 1) *
            (1 - 0.92 * entry.resistance) *
            clamp((3.45 - speed) / 0.85, 0, 1);
        if (!pulse) return;
        const hip = this.#bodies[0];
        // The hip and lifting leg can only reap a leg touching them.
        const leg = LEG[entry.side];
        for (const i of [leg, leg + 1, leg + 2, 0]) {
            const part = this.#bodies[i];
            let contact = null;
            for (const j of [3, 6, 4, 7, 5, 8]) {
                const other = foe.bodies[j];
                const c = part.collider(0).contactCollider(other.collider(0), 0.012);
                if (!c || c.point2.y < part.translation().y - 0.13) continue;
                contact = { other, c };
                break;
            }
            if (!contact) continue;
            const { other, c } = contact;
            // In a face-to-face sweep the foot travels along the mat.
            // A hip turned under the opponent can also lift their thigh.
            const impulse = f
                .clone()
                .multiplyScalar(-2450)
                .setY(4300 * clamp(this.#turn * 1.2, 0, 1))
                .multiplyScalar(pulse);
            other.applyImpulseAtPoint(impulse, c.point2, true);
            part.applyImpulseAtPoint(impulse.negate(), c.point1, true);
            if (this.#floor.contactCollider(entry.plant.collider(0), 0.04))
                hip.applyImpulse(impulse.clone().multiplyScalar(-0.94), true);
            break;
        }
        // Transmit the arm effort at the two jacket anchors.
        for (const sleeve of [true, false]) {
            const anchor = foe.anchorPoint(sleeve ? 'right' : 'lapel');
            const hand = this.#bodies[sleeve ? 14 : 11];
            if (anchor.world.distanceTo(hand.translation()) > 0.45) continue;
            const pull = f
                .clone()
                .multiplyScalar(sleeve ? 1250 : 1030)
                .addScaledVector(lateral, sleeve ? 850 : -750)
                .applyAxisAngle(UP, 1.4 * this.#turnSide)
                .setY((age < 0.16 ? 710 : -650) + (sleeve ? -1 : 1) * 750)
                .multiplyScalar(pulse);
            entry.effort += pull.length();
            anchor.body.applyImpulseAtPoint(pull, anchor.world, true);
            const braced = this.#floor.contactCollider(entry.plant.collider(0), 0.05);
            hand.applyImpulse(pull.negate().multiplyScalar(braced ? 0.28 : 1), true);
        }
    }

    finish(state) {
        if (state.passive) return;
        const change = this.momentum().sub(state.before);
        this.#feedbackTicks = change.length() > 11 ? 24 : Math.max(0, this.#feedbackTicks - 1);
        // Fall detection only observes physics; Recovery decides the rest.
        const hip = this.#bodies[0].translation();
        const chest = this.#bodies[1].translation();
        const down = hip.y < 0.58 && chest.y - hip.y < 0.22;
        this.#downTime = down ? this.#downTime + DT : 0;
        if (down && !this.#wasDown && this.#downTime > 0.18) {
            this.#wasDown = true;
            this.falls++;
            if (!this.#recovery.mode) this.#recovery.impact(false);
        }
        if (!this.recovering && !down) this.#wasDown = false;
    }

    snapshot() {
        return {
            parts: this.#neckPose.project(this.#bodies.map((b) => [b.translation(), b.rotation()])),
            root: { x: this.#root.x, z: this.#root.z },
            lift: { ...this.#lift },
            down: this.#wasDown,
            falls: this.falls,
        };
    }
}

// The practice opponent observes the pelvis and committed steps. Only
// the opening footwork is a low probe; actual attacks use groundCommand.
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
        const lift = { left: false, right: false };
        const aim = {};

        if (self.down || self.recovering) {
            this.#state = 'approach';
            return self.groundCommand({ move, aim });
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
            move.setLength(TUNING.gripSpeed);
            if (this.#timer <= 0 || !gripped) {
                this.#state = 'approach';
                this.#timer = 0.65;
            }
            return self.groundCommand({ move, turn, kick, aim });
        }
        if (self.throwing) return self.groundCommand({ move, aim });

        switch (this.#state) {
            case 'evade-step':
                move = side.multiplyScalar(this.#circle).addScaledVector(dir, -1).setLength(TUNING.gripSpeed);
                break;
            case 'circle':
                move = side.multiplyScalar(this.#circle * 0.72).addScaledVector(dir, -0.35);
                break;
            case 'follow':
                move = dir.clone().multiplyScalar(0.8);
                break;
            case 'probe':
                lift[this.#liftSide] = true;
                move = dir.clone().multiplyScalar(0.55);
                break;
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
                        const opening = closing > 0.52 || foe.lift.left + foe.lift.right > 0.3;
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
        if (lift[this.#liftSide]) {
            const sweep = clamp(1 - this.#timer / 0.32, 0, 1);

            aim[this.#liftSide] = self.root
                .clone()
                .addScaledVector(dir, 0.58)
                .addScaledVector(side, (this.#liftSide === 'left' ? -1 : 1) * (0.16 - sweep * 0.52))
                .setY(0.12);
        }
        if (this.#timer <= 0 && this.#state !== 'approach') {
            this.#state = 'approach';
            this.#timer = 0.3 + this.#rand() * 0.5;
        }
        if (move.length() > TUNING.gripSpeed && gripped) move.setLength(TUNING.gripSpeed);
        // A low exploratory step has no jacket drive or scoring attempt.
        if (lift[this.#liftSide]) return { move, lift, aim };
        return self.groundCommand({ move, aim });
    }
}

export class JudoMatch {
    #world;
    #floor;
    #player;
    #opponent;
    #ai = new JudoOpponent();
    #opponentMode;
    #joints = [];
    #gripCooldown = 0;
    #stretchTime = 0;
    #gripWeight = 0;
    #time = 0;
    #downSince = null;
    #attempts = [null, null];
    #gripping = [false, false];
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
        this.#releaseGrip('reset');
        // Rebuild bodies in place: simplest reliable quick reset.
        const fresh = new JudoMatch({ opponentMode: this.#opponentMode });
        this.#world.free();
        this.#world = fresh.#world;
        this.#floor = fresh.#floor;
        this.#player = fresh.#player;
        this.#opponent = fresh.#opponent;
        this.#ai = new JudoOpponent();
        this.#gripCooldown = 0;
        this.#gripWeight = 0;
        this.#downSince = null;
        this.#attempts.fill(null);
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

    #engageGrip() {
        this.#stretchTime = 0;
        for (const pair of this.#gripPairs()) {
            const target = pair.to.anchorPoint(pair.anchor);
            const hand = pair.from.bodies[ARM[pair.hand] + 2];
            const joint = RAPIER.JointData.spring(
                TUNING.gripRest,
                TUNING.gripStiffness,
                TUNING.gripDamping,
                { x: 0, y: 0.04, z: 0 },
                target.local,
            );
            this.#joints.push(this.#world.createImpulseJoint(joint, hand, target.body, true));
        }
        this.#gripping.fill(true);
        this.gripped = true;
        this.lastEvent = 'grip';
    }

    #releaseGrip(reason) {
        for (const joint of this.#joints) this.#world.removeImpulseJoint(joint, true);
        this.#joints = [];
        if (this.gripped) this.lastEvent = 'grip-break:' + reason;
        this.#gripping.fill(false);
        this.gripped = false;
        this.#gripCooldown = 0.8;
    }

    // Only the first hard torso contact in a continuous action can score.
    // Read incoming velocity before the solver removes the impact.
    #observeLanding(seat, attacker, opponent, incoming) {
        const attempt = this.#attempts[seat];
        if (!attempt) return;

        const trunk = opponent.bodies[1];
        const touch = (body) => this.#floor.contactCollider(body.collider(0), 0.002);
        if (this.#gripping[seat]) attempt.control = this.#time;
        const up = new Vector3(0, 1, 0).applyQuaternion(trunk.rotation());
        const back = new Vector3(1, 0, 0).applyQuaternion(trunk.rotation()).y;
        attempt.speed = Math.max(incoming, attempt.speed - 0.11);
        attempt.rotation = Math.max(attempt.rotation, 1 - up.y);
        const impact = touch(trunk);
        if (!impact && touch(opponent.bodies[2])) {
            this.#attempts[seat] = null;
            return;
        }
        if (!impact && touch(opponent.bodies[0])) attempt.early += DT;
        if (
            this.#time - attempt.start > 1.1 ||
            this.#time - attempt.control > 0.38 ||
            attempt.early > 0.09 ||
            attacker.down ||
            attacker.hipHeight() < 0.42
        ) {
            this.#attempts[seat] = null;
            return;
        }
        if (!impact) return;
        this.#attempts[seat] = null;
        if (
            attempt.entry.effort > 10 &&
            back > 0.64 &&
            Math.abs(up.y) < 0.65 &&
            attempt.rotation > 0.62 &&
            attempt.speed > 1.85 &&
            attacker.upright() &&
            !touch(attacker.bodies[1])
        ) {
            this.#ippons[seat]++;
            if (this.gripped) this.#releaseGrip('landing');
            this.lastEvent = 'ippon';
        }
    }

    // Both seats accept { move, aim, turn, kick }. A supplied second
    // command takes the place of the practice opponent for this tick.
    step(playerCommand, opponentCommand) {
        this.#time += DT;
        this.#gripCooldown = Math.max(0, this.#gripCooldown - DT);
        const dist = this.#player.root.distanceTo(this.#opponent.root);
        const throwing = this.#player.throwing || this.#opponent.throwing;
        // Reaching and grabbing during rise can pin a half-standing athlete.
        const bothUp =
            !this.#player.recovering &&
            !this.#opponent.recovering &&
            this.#player.upright() &&
            this.#opponent.upright();

        // Hands reach as the athletes close in; the grip engages by itself.
        const reach = this.gripped && throwing ? 1 : bothUp ? clamp((1.45 - dist) / 0.45, 0, 1) : 0;
        this.#gripWeight += clamp(reach - this.#gripWeight, -DT * 4, DT * 4);
        for (const [athlete, foe] of [
            [this.#player, this.#opponent],
            [this.#opponent, this.#player],
        ]) {
            athlete.reachWeight = this.#gripWeight;
            athlete.gripped = this.gripped;
            athlete.gripTargets = {
                right: foe.anchorPoint('lapel').world,
                left: foe.anchorPoint('right').world,
            };
        }
        if (!this.gripped && dist < TUNING.gripRange && bothUp && this.#gripCooldown <= 0) {
            this.#engageGrip();
        }
        if (this.gripped && (dist > TUNING.gripBreak || (!bothUp && !throwing))) {
            this.#releaseGrip(!bothUp ? 'fall' : 'distance');
        }
        if (this.gripped) {
            // A grip stretched past what fingers hold slips off.
            const stretch = Math.max(
                ...this.#gripPairs().map((pair) =>
                    new Vector3()
                        .copy(pair.from.handPosition(pair.hand))
                        .distanceTo(pair.to.anchorPoint(pair.anchor).world),
                ),
            );
            this.#stretchTime = stretch > 0.44 ? this.#stretchTime + DT : 0;
            if (this.#stretchTime > 0.2) this.#releaseGrip('stretch');
        }

        const athletes = [this.#player, this.#opponent];
        // A sleeve can stay attached after the inverted partner lets go.
        if (this.gripped && this.#joints.length === 4 && throwing) {
            // Remove the higher pair first when both lose their grip together.
            for (const i of [1, 0]) {
                const athlete = athletes[i];
                if (athletes[1 - i].throwing && athlete.bodies[1].translation().y < athlete.hipHeight() + 0.09) {
                    for (const joint of this.#joints.splice(i * 2, 2)) this.#world.removeImpulseJoint(joint, true);
                    this.#gripping[i] = false;
                }
            }
            if (!this.#joints.length) this.#releaseGrip('fall');
        }
        const controls = this.#player.groundCommand(playerCommand);
        const other = opponentCommand
            ? this.#opponent.groundCommand(opponentCommand)
            : this.#opponentMode === 'ai'
              ? this.#ai.command(this.#opponent, this.#player, this.gripped)
              : this.#opponent.groundCommand({ move: new Vector3() });
        const inputs = [controls, other];
        const stances = athletes.map((athlete, i) => athlete.setStance(inputs[i].move, athletes[1 - i]));
        // Resolve both stances and drives before either attack applies impulses.
        const states = athletes.map((athlete, i) =>
            athlete.prepare({ ...inputs[i], support: stances[i].support, face: athletes[1 - i].root }),
        );
        const speeds = athletes.map((athlete, i) => (states[1 - i].entry ? athlete.upwardSpeed() : 0));
        const incoming = athletes.map((athlete) => -athlete.bodies[1].linvel().y);
        for (const [i, state] of states.entries()) {
            const hook = athletes[i].reap(athletes[1 - i], inputs[i], stances[i], this.#gripping[i]);
            if (!this.#gripping[i]) continue;
            if (hook?.elapsed === DT || (!hook && state.entry && state.age === DT)) {
                this.#attempts[i] = {
                    entry: hook ?? state.entry,
                    start: this.#time,
                    control: this.#time,
                    early: 0,
                    speed: 0,
                    rotation: 0,
                };
            }
            athletes[i].driveThrow(state, athletes[1 - i], speeds[1 - i]);
            athletes[i].pullBack(athletes[1 - i], stances[i], inputs[i].move);
            athletes[i].hookSupport(athletes[1 - i], state, stances[i]);
        }
        this.#world.step();
        for (const [i, athlete] of athletes.entries()) athlete.finish(states[i]);
        for (const [i, athlete] of athletes.entries())
            this.#observeLanding(i, athlete, athletes[1 - i], incoming[1 - i]);

        // A long scramble on the ground resets the exchange.
        if (this.#player.down || this.#opponent.down) {
            this.#downSince ??= this.#time;
            if (this.#time - this.#downSince > 6) this.reset();
        } else {
            this.#downSince = null;
        }
        return this.snapshot();
    }

    snapshot() {
        return {
            time: this.#time,
            gripped: this.gripped,
            gripWeight: this.#gripWeight,
            event: this.lastEvent,
            ippons: this.#ippons[0],
            opponentIppons: this.#ippons[1],
            playerGrip: this.#gripping[0],
            opponentGrip: this.#gripping[1],
            gripCount: this.#joints.length,
            player: this.#player.snapshot(),
            opponent: this.#opponent.snapshot(),
        };
    }
}
