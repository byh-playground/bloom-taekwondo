// BLOOM Judo mockup simulation.
//
// This layer reuses the taekwondo athlete exactly as built: PhysicalRig
// (Rapier bodies + spherical joints + impulse servo motors), RigPose
// channels, the trained footwork networks (drive / stride / plant) and the
// reaction network from controller.json, and the Recovery get-up policy.
// Nothing here animates a skeleton or forces a fall. Judo only injects
// inputs at the mockup layer: a desired locomotion velocity, which foot is
// lifted, a mouse-swing vector, and real Rapier spring joints for the grip.
// Falling, bracing, countering and scrambling are physics outcomes.
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion } from 'three';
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

// Tuning levers (no stats/gauges): lift speed, hip inertia, swing curve,
// grip stiffness/break distance, traction, balance strength live here.
export const TUNING = Object.freeze({
    walkSpeed: 1.85,
    gripSpeed: 1.45,
    liftRate: 5.2, // foot lift ease per second
    hookHeight: 0.12,
    hookForward: 0.62,
    swingAccel: 26, // mouse velocity -> foot offset acceleration
    swingSpring: 30,
    swingDamping: 6.5,
    swingReach: 0.72,
    hipTorque: 3.0, // swing -> waist rotation impulse
    yawKick: 2.6,
    gripRange: 1.08,
    gripBreak: 1.22,
    gripStiffness: 1900,
    gripDamping: 110,
    gripRest: 0.24,
    traction: 3.4,
    stepCapture: 0.09, // balance stepping toward the fall direction
});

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
    #gait = 0;
    #clock = 0;
    #plants = [null, null];
    #base = null;
    #reference = [new Vector3(), new Vector3()];
    #feedbackTicks = 0;
    #mass;
    #lift = { left: 0, right: 0 };
    #balanceLoad = 0;
    #aim = { left: null, right: null };
    #footOffset = { left: new Vector3(), right: new Vector3() };
    #footOffsetVel = { left: new Vector3(), right: new Vector3() };
    #yawKick = 0;
    #yawKickVel = 0;
    #downTime = 0;
    #whipTime = 0;
    #wasDown = false;
    falls = 0;
    // Grip anchor targets in world space, set by the match each tick.
    gripTargets = null;
    gripped = false; // { right: Vector3, left: Vector3, weight }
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
    // Opposing impulses at the jacket and leg form a couple. Losing
    // balance reduces motor authority briefly, in proportion to the load.
    reap(contact, impulse) {
        this.#balanceLoad = Math.min(0.28, this.#balanceLoad + impulse.length() / 180);
        contact.applyImpulse(impulse, true);
        this.#bodies[1].applyImpulseAtPoint(impulse.negate(), this.anchorPoint('lapel').world, true);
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

    // command: { move: Vector3 desired velocity (world, y=0), face: Vector3
    // opponent root, lift: {left,right} bool, swing: {x,y} mouse velocity
    // in px/s, aim: world-space foot targets }
    prepare(command) {
        this.#clock += DT;
        const hip = this.#bodies[0].translation();
        this.#root.x = hip.x;
        this.#root.z = hip.z;
        this.#root.y = 0;

        const assist = this.#recovery.update();
        if (this.#recovery.passive()) {
            this.#recovery.coast();
            this.#lift.left = Math.max(0, this.#lift.left - DT * 3);
            this.#lift.right = Math.max(0, this.#lift.right - DT * 3);
            return { passive: true };
        }

        // Face the opponent; the waist kick from a swing adds on top.
        const toFoe = new Vector3().copy(command.face).sub(this.#root).setY(0);
        if (toFoe.lengthSq() > 1e-6) {
            const want = Math.atan2(-toFoe.z, toFoe.x);
            this.#yaw += clamp(wrapAngle(want - this.#yaw), -3.2 * DT, 3.2 * DT);
        }
        this.#yawKickVel += (-this.#yawKick * 13 - this.#yawKickVel * 5.5) * DT;
        this.#yawKick += this.#yawKickVel * DT;

        // Foot lift ownership: while a foot is lifted the stride network no
        // longer owns its ankle target; the mockup layer does. Releasing
        // hands it back and the plant network re-plants it.
        for (const side of ['left', 'right']) {
            const target = command.lift[side] && !this.#recovery.mode ? 1 : 0;
            const rate = TUNING.liftRate * DT;
            this.#lift[side] += clamp(target - this.#lift[side], -rate, rate);
            if (this.#lift[side] < 0.02 && target === 0) {
                this.#footOffset[side].multiplyScalar(0.8);
                this.#footOffsetVel[side].multiplyScalar(0.8);
            }
        }
        const lifted = Math.max(this.#lift.left, this.#lift.right);

        // A fast sweep still turns the waist while the cursor steers the ankle.
        const swing = command.swing ?? { x: 0, y: 0 };
        const swingSpeed = Math.hypot(swing.x, swing.y);
        const whip = clamp((swingSpeed - 350) / 1600, 0, 1);
        for (const side of ['left', 'right']) {
            const lift = this.#lift[side];
            if (lift < 0.05) continue;
            const offset = this.#footOffset[side];
            const vel = this.#footOffsetVel[side];
            if (!command.aim) {
                const ax = (-swing.y / 1400) * TUNING.swingAccel;
                const az = (swing.x / 1400) * TUNING.swingAccel;
                vel.x += (ax - offset.x * TUNING.swingSpring - vel.x * TUNING.swingDamping) * DT;
                vel.z += (az - offset.z * TUNING.swingSpring - vel.z * TUNING.swingDamping) * DT;
                vel.y += (-offset.y * TUNING.swingSpring - vel.y * TUNING.swingDamping) * DT;
                offset.addScaledVector(vel, DT).clampLength(0, TUNING.swingReach);
            }
            if (whip > 0) {
                // Waist rotation from the whip, in the swing's lateral sense.
                const dir = Math.sign(swing.x) || 1;
                const torque = -dir * whip * lift * TUNING.hipTorque * DT * 60;
                for (const i of [0, 1]) {
                    this.#bodies[i].applyTorqueImpulse(new Vector3(0, torque * (i ? 0.6 : 1), 0), true);
                }
                this.#yawKickVel += -dir * whip * lift * TUNING.yawKick * DT * 8;
                // The hooked foot itself carries momentum into the sweep.
                const foot = this.#bodies[LEG[side] + 2];
                const rot = new Quaternion().setFromAxisAngle(UP, this.#yaw + this.#yawKick);
                const push = command.aim
                    ? new Vector3(swing.x / 1400, -swing.y / 1400, 0)
                    : new Vector3(-swing.y / 1400, 0, swing.x / 1400).applyQuaternion(rot);
                push.multiplyScalar(whip * lift * 1.3);
                foot.applyImpulse(push, true);
            }
        }

        // Locomotion: desired velocity through the trained drive network,
        // exactly like the taekwondo walk. One lifted foot cuts traction,
        // both feet up removes it: attacking costs your own support.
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
        channels[4] += 0.1 * sway + this.#yawKick * 0.8;
        channels[9] += 0.06 * sway;
        channels[3] += this.#recovery.lean;

        const origin = this.#root.clone().addScaledVector(this.#velocity.clone().setY(0), 0.025);
        if (!this.#base) this.#base = origin.clone();
        const baseDelta = origin.clone().sub(this.#base).setY(0);
        const baseStep = 1.3 * DT;
        if (baseDelta.length() > baseStep) baseDelta.setLength(baseStep);
        this.#base.add(baseDelta);
        origin.x = this.#base.x;
        origin.z = this.#base.z;
        const rot = new Quaternion().setFromAxisAngle(UP, this.#yaw + this.#yawKick);
        const local = rot.clone().invert();
        const moveLocal = this.#velocity.clone().setY(0).applyQuaternion(local);
        // Balance stepping: stance centre shifts toward where the body is
        // actually travelling beyond the commanded velocity (capture point).
        const drift = new Vector3().copy(this.#bodies[0].linvel()).setY(0).sub(this.#velocity.clone().setY(0));
        const capture = drift
            .multiplyScalar(this.gripped ? TUNING.stepCapture * 0.55 : TUNING.stepCapture)
            .applyQuaternion(local);
        capture.x = clamp(capture.x, -0.3, 0.3);
        capture.z = clamp(capture.z, -0.3, 0.3);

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
        const drop = clamp(steps[0][5], 0, 0.1);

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
            const lift = this.#lift[side];
            if (lift > 0) {
                const target = command.aim?.[side];
                if (target) {
                    // Aim the foot center in rig space. Two-bone IK limits reach.
                    const goal = target.clone().sub(origin).applyQuaternion(local);
                    goal.x -= 0.09;
                    goal.y += 0.016 + drop + lifted * 0.03 - sink;
                    goal.z += sign * 0.04;
                    this.#aim[side] = goal;
                }
                const hook = command.aim
                    ? (this.#aim[side] ?? stance)
                    : new Vector3(TUNING.hookForward, TUNING.hookHeight, sign * 0.04).add(this.#footOffset[side]);
                hook.y = Math.max(0.05, hook.y);
                ankle.lerp(hook, lift * lift * (3 - 2 * lift));
            }
        });

        for (const p of parts) {
            p.center.applyQuaternion(rot).add(origin);
            p.center.y += sink;
            p.center.y -= 0.016 + drop + this.#recovery.lowering + lifted * 0.03;
            p.rotation.premultiply(rot);
        }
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
            // Draw the jacket toward the supporting hip as the sweeping leg rises.
            const pull = (
                command.aim
                    ? new Vector3(Math.min(0, swing.y / 850), -0.35, swing.x / 1400)
                    : new Vector3(-swing.y / 1400, -0.35, swing.x / 1400)
            )
                .applyQuaternion(new Quaternion().setFromAxisAngle(UP, this.#yaw))
                .multiplyScalar(whip * lifted * (this.#whipTime < 0.4 ? 0.24 : 0.08));
            for (const side of ['left', 'right']) {
                const base = ARM[side];
                const target = this.gripTargets[side].clone().add(pull);
                const w = this.reachWeight;
                parts[base + 2].center.lerp(target, w);
                parts[base + 1].center.lerp(parts[base].center.clone().lerp(target, 0.55), w * 0.8);
            }
        }

        this.#recovery.adjust(parts);
        const before = this.momentum();
        const baseProfile = whip > 0.25 && lifted > 0.4 ? SWING_RIG : JUDO_RIG;
        this.#balanceLoad = Math.max(0, this.#balanceLoad - DT);
        const saturation = clamp(1.12 - tilt * 1.9, 0.32, 1) * (1 - 0.9 * Math.min(1, this.#balanceLoad * 6));
        const scaled = (profile) => ({
            ...profile,
            positionGain: profile.positionGain * saturation,
            rotationGain: profile.rotationGain * saturation,
            limit: profile.limit * saturation,
        });
        const motor = this.#rig.drive(parts, 0, new Vector3(Math.sin(this.#yaw), 0, Math.cos(this.#yaw)), {
            core: scaled(baseProfile.core),
            neck: baseProfile.neck,
            legs: scaled(baseProfile.legs),
            arm: baseProfile.arm,
            hand: baseProfile.hand,
        });

        const grounded = [5, 8].filter(
            (i) =>
                this.#floor.contactCollider(this.#bodies[i].collider(0), 0.035) &&
                this.#bodies[i].translation().y < 0.22,
        ).length;
        this.#whipTime = whip > 0.4 && lifted > 0.4 ? this.#whipTime + DT : Math.max(0, this.#whipTime - DT * 2);
        const pivotSlip = clamp(1.25 - this.#whipTime * 0.9, 0.3, 1);
        const supportFactor = Math.max(0, 1 - 0.45 * (this.#lift.left + this.#lift.right)) * (grounded / 2) * pivotSlip;
        const supported = grounded > 0;
        const traction = new Vector3();
        if (supported && !this.#recovery.mode) {
            traction
                .copy(this.#velocity)
                .setY(0)
                .sub(before.clone().divideScalar(this.#mass))
                .clampLength(0, TUNING.traction * supportFactor * (this.gripped ? 0.55 : 1) * DT)
                .multiplyScalar(this.#mass);
        }
        const correction = traction.sub(this.#recovery.mode === 'rise' ? motor.setY(0) : motor);
        for (const b of this.#bodies) {
            b.applyImpulse(correction.clone().multiplyScalar(b.mass() / this.#mass), true);
        }
        return { before, passive: false };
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
        if (!down && hip.y > 0.8) this.#wasDown = false;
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

// Minimal opponent: approach, grip, push/pull steps, and simple defensive
// reactions (lift the threatened foot, step the weight away, occasionally
// counter-swing). No complex AI, no scripted outcomes.
export class JudoOpponent {
    #state = 'approach';
    #timer = 0;
    #liftSide = null;
    #swing = { x: 0, y: 0 };
    #seed = 7;
    #rand() {
        this.#seed = (this.#seed * 16807) % 2147483647;
        return this.#seed / 2147483647;
    }
    command(self, foe, gripped, foeCommand) {
        this.#timer -= DT;
        const toFoe = new Vector3().copy(foe.root).sub(self.root).setY(0);
        const dist = toFoe.length();
        const dir = dist > 1e-6 ? toFoe.clone().divideScalar(dist) : new Vector3(1, 0, 0);
        const side = new Vector3(-dir.z, 0, dir.x);
        const foeLift = Math.max(foe.lift.left, foe.lift.right);
        const foeSwing = Math.hypot(foeCommand.swing.x, foeCommand.swing.y);
        let move = new Vector3();
        let lift = { left: false, right: false };
        this.#swing = { x: 0, y: 0 };

        if (self.down || self.recovering) {
            this.#state = 'approach';
            return { move, lift, swing: this.#swing };
        }

        // Defense: a lifted, whipping foot threatens the near leg. Lift it,
        // step the weight away, or (sometimes) counter with our own swing.
        if (gripped && foeLift > 0.55 && foeSwing > 700 && this.#timer <= 0.15) {
            const roll = this.#rand();
            if (roll < 0.45) {
                this.#state = 'evade-lift';
                this.#liftSide = foe.lift.left > foe.lift.right ? 'right' : 'left';
                this.#timer = 0.42;
            } else if (roll < 0.8) {
                this.#state = 'evade-step';
                this.#timer = 0.5;
            } else {
                this.#state = 'counter';
                this.#liftSide = this.#rand() < 0.5 ? 'left' : 'right';
                this.#timer = 0.55;
            }
        }

        switch (this.#state) {
            case 'evade-lift':
                lift[this.#liftSide] = true;
                move = side.multiplyScalar(0.7).addScaledVector(dir, -0.5);
                break;
            case 'evade-step':
                move = side.multiplyScalar(this.#rand() < 0.5 ? 1.1 : -1.1).addScaledVector(dir, -0.8);
                break;
            case 'counter':
                lift[this.#liftSide] = true;
                this.#swing = { x: (this.#liftSide === 'left' ? -1 : 1) * 1900, y: 500 };
                move = dir.clone().multiplyScalar(0.4);
                break;
            case 'attack':
                lift[this.#liftSide] = true;
                if (this.#timer < 0.32) {
                    this.#swing = { x: (this.#liftSide === 'left' ? 1 : -1) * 2100, y: 650 };
                }
                move = dir.clone().multiplyScalar(0.55);
                break;
            default: {
                if (dist > 0.92) {
                    move = dir.clone().multiplyScalar(TUNING.walkSpeed * 0.85);
                } else if (gripped) {
                    // Push/pull and circle while holding on.
                    const push = Math.sin(this.#timer * 1.7) > 0 ? 0.85 : -0.7;
                    move = dir
                        .clone()
                        .multiplyScalar(push)
                        .addScaledVector(side, 0.45 * Math.sin(this.#timer * 0.9));
                    if (this.#timer <= 0 && this.#rand() < 0.012) {
                        this.#state = 'attack';
                        this.#liftSide = this.#rand() < 0.5 ? 'left' : 'right';
                        this.#timer = 0.62;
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
        if (move.length() > TUNING.gripSpeed && gripped) move.setLength(TUNING.gripSpeed);
        return { move, lift, swing: this.#swing };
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
    gripped = false;
    lastEvent = '';

    constructor({ opponentMode = 'ai' } = {}) {
        this.#opponentMode = opponentMode;
        this.#world = new RAPIER.World(new Vector3(0, -9.81, 0));
        this.#world.timestep = DT;
        this.#floor = this.#world.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.05, 8).setTranslation(0, -0.05, 0).setCollisionGroups(0x20005),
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
        this.gripped = true;
        this.lastEvent = 'grip';
    }

    #releaseGrip(reason) {
        for (const joint of this.#joints) this.#world.removeImpulseJoint(joint, true);
        this.#joints = [];
        if (this.gripped) this.lastEvent = 'grip-break:' + reason;
        this.gripped = false;
        this.#gripCooldown = 0.8;
    }

    // playerCommand: { move, lift, swing, aim }
    step(playerCommand) {
        this.#time += DT;
        this.#gripCooldown = Math.max(0, this.#gripCooldown - DT);
        const dist = this.#player.root.distanceTo(this.#opponent.root);
        const bothUp = this.#player.upright() && this.#opponent.upright();

        // Hands reach as the athletes close in; the grip engages by itself.
        const reach = bothUp ? clamp((1.45 - dist) / 0.45, 0, 1) : 0;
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
        if (this.gripped && (dist > TUNING.gripBreak || !bothUp)) {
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

        if (this.gripped && dist < 0.74) {
            const apart = new Vector3().copy(this.#player.root).sub(this.#opponent.root).setY(0);
            if (apart.lengthSq() > 1e-6) {
                apart.normalize().multiplyScalar((0.74 - dist) * 260 * DT);
                for (const b of this.#player.bodies) b.applyImpulse(apart.clone().multiplyScalar(b.mass() / 42), true);
                for (const b of this.#opponent.bodies)
                    b.applyImpulse(apart.clone().multiplyScalar(-b.mass() / 42), true);
            }
        }
        const aiCommand =
            this.#opponentMode === 'ai'
                ? this.#ai.command(this.#opponent, this.#player, this.gripped, playerCommand)
                : {
                      move: new Vector3(),
                      lift: { left: false, right: false },
                      swing: { x: 0, y: 0 },
                  };
        const a = this.#player.prepare({
            ...playerCommand,
            face: this.#opponent.root,
        });
        const b = this.#opponent.prepare({
            ...aiCommand,
            face: this.#player.root,
        });
        // A rising leg can lever a gripped opponent over the support foot.
        // Transfer force only through actual leg contact and the jacket grip.
        if (
            this.gripped &&
            playerCommand.aim &&
            playerCommand.swing?.y < 0 &&
            playerCommand.lift.left !== playerCommand.lift.right
        ) {
            for (const side of ['left', 'right']) {
                if (!playerCommand.aim[side] || this.#player.lift[side] < 0.6) continue;
                const leg = this.#player.bodies.slice(LEG[side], LEG[side] + 3);
                const contact = this.#opponent.bodies
                    .slice(3, 9)
                    .find((body) =>
                        leg.some(
                            (part) => part.linvel().y > 0.3 && part.collider(0).contactCollider(body.collider(0), 0.01),
                        ),
                    );
                if (!contact) continue;
                const force = clamp(-playerCommand.swing.y / 1200, 0, 1) * 1700 * DT;
                const impulse = this.#opponent.root
                    .clone()
                    .sub(this.#player.root)
                    .normalize()
                    .setY(1)
                    .multiplyScalar(force);
                this.#opponent.reap(contact, impulse);
                break;
            }
        }
        this.#world.step();
        this.#player.finish(a);
        this.#opponent.finish(b);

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
            player: this.#player.snapshot(),
            opponent: this.#opponent.snapshot(),
        };
    }
}
