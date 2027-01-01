// BLOOM Judo mockup simulation.
//
// This layer reuses the taekwondo athlete exactly as built: PhysicalRig
// (Rapier bodies + spherical joints + impulse servo motors), RigPose
// channels, the trained footwork networks (drive / stride / plant) and
// the Recovery get-up policy.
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

const REST = [0.18, -0.89, 0.155, 0.1, 0, 0, 0, 0, 0, 0.35];
const MOVE_SPEED = 2.75;

export const TUNING = Object.freeze({
    walkSpeed: 1.85,
    aimSpeed: 7, // m/s limit for tracking a moving foot target
    liftRate: 5.2, // foot lift ease per second
    stepReach: 0.48,
    raisedReach: 0.96,
    aimHeight: 1.1,
    kickRise: 0.16,
    sweepPeak: 0.36, // seconds to peak hip extension
    sweepDuration: 0.76, // includes the return to stance
    pivotDrop: 0.22, // metres of knee flexion on entry
    kickDuration: 0.55,
    gripAdvance: 3, // full hand travel per second
    gripReach: 0.205, // hand centre to cloth anchor; also require palm proximity
    fingerReach: 0.055,
    gripStrength: 505, // N at one cloth anchor
    gripStiffness: 4200,
    gripDamping: 75,
    ipponImpulse: 20, // N·s normal to the mat, accumulated during initial back contact
    supportRadius: 0.27, // metres from the stance centre to its edge
    traction: 1.5, // max lateral impulse per unit of support impulse
    stepCapture: 0.09, // balance stepping toward the fall direction
});

// Give the leg more horizontal room as the ankle comes up. The rig's
// two-bone solver still limits the actual reach from the moving hip.
export function footReach(y) {
    const height = clamp((y - 0.065) / 0.58, 0, 1);
    return TUNING.stepReach + (TUNING.raisedReach - TUNING.stepReach) * height * (2 - height);
}

// Both athletes always have the same actuator limits. Inputs change
// joint targets, never the strength of a hit or the other body's velocity.
const JUDO_RIG = Object.freeze({
    core: PhysicalRig.motorProfile(25, 52, 0.26, 0.32, 1.1),
    neck: PhysicalRig.motorProfile(12, 28, 0.1, 0.12, 0.35),
    legs: PhysicalRig.motorProfile(36, 52, 0.31, 0.26, 2.8),
    arm: PhysicalRig.motorProfile(32, 45, 0.36, 0.18, 2.1),
    hand: PhysicalRig.motorProfile(48, 46, 0.48, 0.21, 3.2),
});

// Part indices from RigPose.fromChannels (side = 1): right leg 3..5,
// left leg 6..8, right arm 9..11, left arm 12..14.
const LEG = { right: 3, left: 6 };
const ARM = { right: 9, left: 12 };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function normalImpulse(world, a, b) {
    let total = 0;
    world.contactPair(a, b, (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i++) total += manifold.contactImpulse(i);
    });
    return total;
}

// Pose targets only. Rotate the thigh about the hip and the shin about
// the resulting knee. Keep the segment lengths of the actual rig. The
// motors and contacts decide how much of this arc the body can follow.
function sweepLeg(parts, kick, origin, local, amount) {
    const index = LEG[kick.side];
    const hip = parts[index].anchor;
    const aim = kick.entry?.weight && kick.entry.through ? kick.entry.through : kick.origin;
    const lateral = aim.clone().sub(origin).applyQuaternion(local).z;
    const spread = clamp(lateral - (kick.side === 'right' ? 0.1 : -0.1), -0.32, 0.32);
    const direction = (angle) => new Vector3(-Math.sin(angle), -Math.cos(angle), spread).normalize();
    let anchor = hip;
    // Use unwrapped pitches from downward vertical. The calf travels
    // beyond pi as the heel folds back, so atan2 would reverse its arc.
    const pitches = [1.96, 3.42];
    for (const [i, end] of pitches.entries()) {
        const part = parts[index + i];
        const target = direction(end);
        const initial = kick.elapsed < TUNING.sweepPeak ? kick.startLeg[i] : UP.clone().applyQuaternion(part.rotation);
        const start = Math.atan2(-initial.x, -initial.y);
        const axis = direction(start + (end - start) * amount);
        axis.z = initial.z * (1 - amount) + target.z * amount;
        axis.normalize();
        part.anchor.copy(anchor);
        part.center.copy(anchor).addScaledVector(axis, part.length * 0.5);
        part.rotation.setFromUnitVectors(UP, axis);
        anchor = anchor.clone().addScaledVector(axis, part.length);
    }
    const sole = parts[index + 2];
    sole.anchor.copy(anchor);
    sole.rotation.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -0.9 * amount));
    sole.center.copy(UP).applyQuaternion(sole.rotation).multiplyScalar(0.09).add(anchor);
}

export class JudoAthlete {
    #world;
    #floor;
    #rig;
    #bodies;
    #recovery;
    #neckPose = new NeckPoseProjection();
    #root;
    #velocity = new Vector3();
    #pull = new Vector3();
    #yaw;
    #turn = 0;
    #turnSide = 1;
    #gait = 0;
    #clock = 0;
    #plants = [null, null];
    #base = null;
    #mass;
    #lift = { left: 0, right: 0 };
    #control = { left: 0, right: 0 };
    #kick = null;
    gripDepth = { left: 0, right: 0 };
    holds = { left: false, right: false };
    speedAlong(direction) {
        return this.momentum().dot(direction) / this.#mass;
    }
    get turnProgress() {
        return this.#turn;
    }
    get plantSide() {
        return this.footPosition('left').y <= this.footPosition('right').y ? 'left' : 'right';
    }
    get kicking() {
        return !!this.#kick;
    }

    #aim = { left: null, right: null };
    #paths = { left: null, right: null };
    #downTime = 0;
    onMat = false;
    #wasDown = false;
    falls = 0;
    // Grip anchor targets in world space, set by the match each tick.
    gripTargets = {};
    reachWeight = 0;

    constructor({ world, floor, startX, facing = 0, groups }) {
        this.#world = world;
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
    // The jacket follows the trunk and upper arm. Positive local Y on
    // the upper arm runs from shoulder to elbow.
    anchorPoint(kind, depth = 0) {
        const collar = kind === 'lapel';
        // Trace the sleeve from cuff to elbow to biceps. Both segments
        // meet at their shared joint (forearm 26 cm, upper arm 29 cm).
        const along = 0.21 - 0.39 * depth;
        const body = this.#bodies[collar ? 1 : ARM[kind] + Number(along > 0)];
        const local = collar
            ? new Vector3(
                  0.17 - 0.25 * depth,
                  0.16 + 0.09 * depth,
                  -0.09 - 0.07 * Math.sin(Math.PI * depth) - 0.035 * depth,
              )
            : new Vector3(0, along > 0 ? along - 0.13 : along + 0.145, 0);
        return {
            body,
            local,
            world: local.clone().applyQuaternion(new Quaternion().copy(body.rotation())).add(body.translation()),
        };
    }
    supportImpulse = 0;
    grounded() {
        return [5, 8].some((i) => this.#floor.contactCollider(this.#bodies[i].collider(0), 0.008));
    }
    momentum() {
        const m = new Vector3();
        for (const b of this.#bodies) m.addScaledVector(b.linvel(), b.mass());
        return m.setY(0);
    }

    // Launch from the physical foot even if contact blocked the aimed position.
    motionCommand({ move, turn, aim, kick, entry, pull, hook }) {
        const targets = {};
        const lift = { left: false, right: false };
        if (this.recovering || this.down) {
            this.#paths.left = this.#paths.right = null;
            this.#kick = null;
            return { move, turn, lift, aim: targets };
        }
        for (const side of ['left', 'right']) {
            const point = aim?.[side];
            if (!point) {
                this.#paths[side] = null;
                continue;
            }
            const previous = this.#paths[side];
            const velocity = previous ? previous.velocity : new Vector3();
            if (previous) velocity.lerp(point.clone().sub(previous.point).multiplyScalar(HZ), 0.4);
            this.#paths[side] = { point: point.clone(), velocity };
            targets[side] = point
                .clone()
                .sub(this.#root)
                .setY(0)
                // Let the knee solver limit a low reach around an ankle.
                .clampLength(0, Math.max(hook ? 0.79 : 0, footReach(point.y)))
                .add(this.#root)
                .setY(clamp(point.y, 0.065, TUNING.aimHeight));
        }
        if (!this.#kick && (kick === 'left' || kick === 'right')) {
            const foot = this.#bodies[LEG[kick] + 2];
            const origin = new Vector3().copy(foot.translation());
            this.#kick = {
                side: kick,
                entry,
                origin,
                pivot: turn,
                startLeg: turn
                    ? [0, 1].map((i) =>
                          UP.clone()
                              .applyQuaternion(this.#bodies[LEG[kick] + i].rotation())
                              .applyQuaternion(new Quaternion().copy(this.#bodies[0].rotation()).invert()),
                      )
                    : null,
                elapsed: 0,
                raised: this.#control[kick] > 0 && origin.y > 0.18,
            };
        }
        if (this.#kick) {
            const { side, origin, elapsed } = this.#kick;
            const phase =
                elapsed < TUNING.kickRise
                    ? elapsed / TUNING.kickRise
                    : (TUNING.kickDuration - elapsed) / (TUNING.kickDuration - TUNING.kickRise);
            const height = Math.sin((clamp(phase, 0, 1) * Math.PI) / 2);
            // A raised foot starts its upswing here, without first dropping
            // back to the mat. Keep the ground launch unchanged.
            const start = this.#kick.raised && elapsed < TUNING.kickRise ? origin.y : 0.065;
            const peak = this.#kick.raised ? Math.max(1.045, Math.min(1.53, origin.y + 0.65)) : 1.045;
            // Extend along the direction the player placed the leg.
            const direction = origin.clone().sub(this.#root).setY(0).clampLength(0, 0.5);
            targets[side] = origin
                .clone()
                .addScaledVector(direction, 0.55 * height)
                .setY(start + height * (peak - start));
            // Aim through the opening sampled on press. Later movement
            // of the other athlete cannot steer a kick already in flight.
            entry = this.#kick.entry;
            if (entry?.through) {
                const high = targets[side].y;
                targets[side].lerp(entry.through, height * entry.weight).setY(high);
            }
            if (elapsed > TUNING.kickRise) {
                const follow = clamp((elapsed - TUNING.kickRise) / 0.24, 0, 1);
                targets[side].lerp(this.#root.clone().addScaledVector(this.#velocity, 0.18).setY(0.065), follow);
            }
            lift[side] = true;
            this.#kick.elapsed += DT;
            if (this.#kick.elapsed >= (this.#kick.pivot ? TUNING.sweepDuration : TUNING.kickDuration)) {
                this.#kick = null;
            }
        }
        return { move, turn, lift, aim: targets, entry, pull };
    }

    // Movement and foot targets are world-space for both athletes.
    #stumble = 0;
    loseSupport() {
        // Once the trapped foot can no longer catch the leaning body, give
        // momentum and gravity a short window before resuming balance steps.
        const hip = this.#bodies[0].translation();
        const chest = this.#bodies[1].translation();
        if (this.#stumble <= 0 && (chest.y - hip.y < 0.19 || hip.y < 0.68)) this.#stumble = 0.55;
    }
    prepare(command) {
        this.#clock += DT;
        const hip = this.#bodies[0].translation();

        // A judoka can stand with flexed knees below the dojang's upright
        // height. Use the same support contacts that authorize locomotion.
        const grounded = this.grounded();
        const standing = this.recovering && grounded && hip.y > 0.75 && this.#bodies[1].translation().y - hip.y > 0.15;
        const assist = this.#recovery.update(standing);
        if (this.#recovery.passive()) {
            this.#recovery.coast();
            this.#pull.set(0, 0, 0);
            this.#control.left = this.#control.right = 0;
            this.#lift.left = Math.max(0, this.#lift.left - DT * 3);
            this.#lift.right = Math.max(0, this.#lift.right - DT * 3);
            return { passive: true };
        }

        if (this.recovering) this.#stumble = 0;
        if (this.#stumble > 0) {
            this.#stumble -= DT;
            return { passive: false };
        }
        // Choose a pivot on entry, then keep that side through the return.
        // Movement stays in world space even while our back faces the opponent.
        const toFoe = command.face.clone().sub(this.#root).setY(0);
        if (toFoe.lengthSq() > 1e-6 && !this.#kick) {
            const want = Math.atan2(-toFoe.z, toFoe.x);
            this.#yaw += clamp(wrapAngle(want - this.#yaw), -4.5 * DT, 4.5 * DT);
        }
        const age = this.#kick?.elapsed ?? 0;
        // A held pivot lowers the hips. A leg extension follows through
        // with the shoulders, with the same motion on a miss.
        const swing = Math.sin(Math.PI * clamp(age / 0.38, 0, 1));
        const gather = Math.sin(Math.PI * clamp(age / 0.21, 0, 1));
        const phase =
            age < TUNING.sweepPeak
                ? age / TUNING.sweepPeak
                : (TUNING.sweepDuration - age) / (TUNING.sweepDuration - TUNING.sweepPeak);
        const sweep = this.#kick?.pivot ? phase * phase * (3 - 2 * phase) : 0;
        const turning = command.turn && !this.#recovery.mode;
        if (turning && !this.#turn) {
            const cross = toFoe.z * command.move.x - toFoe.x * command.move.z;
            this.#turnSide = Math.abs(cross) > 0.1 ? Math.sign(cross) : command.aim.left ? -1 : 1;
        }
        this.#turn += clamp((turning ? 1 : 0) - this.#turn, -DT * 2.5, DT * 2.5);
        const turn = this.#turn ** 2 * (3 - 2 * this.#turn);
        const heading = this.#yaw + this.#turnSide * turn * Math.PI;

        // Blend from walking to a directly aimed foot; both use the same motors.
        for (const side of ['left', 'right']) {
            const target = command.lift[side] && !this.#recovery.mode ? 1 : 0;
            const rate = TUNING.liftRate * DT;
            this.#lift[side] += clamp(target - this.#lift[side], -rate, rate);
            const controlled = command.aim[side] && !this.#recovery.mode ? 1 : 0;
            this.#control[side] += clamp(controlled - this.#control[side], -rate, rate);
        }
        const lifted = Math.max(this.#lift.left, this.#lift.right);

        const want = assist ? new Vector3() : command.move.clone().setY(0).clampLength(0, TUNING.walkSpeed);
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

        const channels = REST.slice();
        const sway = Math.sin(this.#clock * 4.4) * (1 - run) + Math.sin(this.#gait) * run;
        channels[3] += 0.05 * sway + lifted * 0.06;
        channels[4] += 0.1 * sway;
        channels[9] += 0.06 * sway;
        channels[3] += this.#recovery.lean;

        const origin = this.#root.clone().addScaledVector(this.#velocity.clone().setY(0), 0.025);
        if (!this.#base) this.#base = origin.clone();
        const baseDelta = origin.clone().sub(this.#base).setY(0);
        // Keep the stance moving under the pelvis without teleporting feet.
        const baseStep = MOVE_SPEED * DT;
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
        // Treat a drag as a reach from our own shoulders. Only the hands
        // that still have cloth can transfer it through their spring.
        const pulling = command.pull && (this.holds.left || this.holds.right);
        const reach = pulling ? command.pull.clone().setY(0).clampLength(0, 1) : new Vector3();
        this.#pull.lerp(reach, 16 * DT);
        const drag = this.#pull.clone().applyQuaternion(local);
        shift.addScaledVector(drag, 0.22);
        channels[3] -= shift.x + turn * 0.46 + sweep * 0.83;
        channels[4] += swing * this.#turnSide * (0.82 - 0.6 * sweep) - drag.z * 0.3;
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
        // Finish extending the stance knee before the thigh peaks.
        // Ease it back only as the sweeping leg returns.
        const brace = this.#kick?.pivot ? Math.min(1, age / 0.14, (TUNING.sweepDuration - age) / 0.12) : 0;
        const drop = clamp(steps[0][5], 0, 0.1) + turn * TUNING.pivotDrop * (1 - (this.#kick?.pivot ? brace : rise));

        const sink = clamp(hip.y - HEIGHT, -0.55, 0) * 0.65 * (1 - brace);
        const entry = command.entry;
        const headingGoal = entry?.toe.clone().applyQuaternion(local);
        const toeAngle = entry ? clamp(Math.atan2(-headingGoal.z, headingGoal.x), -1.25, 1.25) * entry.weight : 0;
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
            // Bring the supporting ankle under the pelvis without pinning it to the mat.
            if (sweep > 0 && this.#kick.side !== side) {
                stance.lerp(new Vector3(-0.02, 0.073 + drop, sign * 0.085), brace);
            }
            ankle.copy(stance);
            const blend = this.#control[side];
            if (blend > 0) {
                const target = command.aim?.[side];
                // The hip arc owns this leg until it returns to stance.
                if (this.#kick?.pivot && this.#kick.side === side) {
                    this.#aim[side] = null;
                    return;
                }
                if (target) {
                    // Aim the foot center in rig space. Two-bone IK limits reach.
                    const goal = target.clone().sub(origin).applyQuaternion(local);
                    const guided = entry?.side === side;
                    const yaw = guided ? toeAngle : 0;
                    goal.x -= 0.09 * Math.cos(yaw);
                    goal.z += 0.09 * Math.sin(yaw);
                    goal.y += 0.016 + drop + lifted * 0.03 - sink;
                    goal.z += sign * 0.04 * (guided ? 1 - entry.weight : 1);
                    this.#aim[side] = goal;
                }
                const hook = this.#aim[side] ?? stance;
                hook.y = Math.max(0.05, hook.y);
                ankle.lerp(hook, blend * blend * (3 - 2 * blend));
            }
        });

        if (sweep > 0) sweepLeg(parts, this.#kick, origin, local, sweep);
        else if (entry) {
            const sole = parts[LEG[entry.side] + 2];
            const turnFoot = new Quaternion().setFromAxisAngle(UP, toeAngle * this.#control[entry.side]);
            sole.center.sub(sole.anchor).applyQuaternion(turnFoot).add(sole.anchor);
            sole.rotation.premultiply(turnFoot);
        }
        for (const p of parts) {
            p.center.applyQuaternion(rot).add(origin);
            p.center.y += sink;
            p.center.y -= 0.016 + drop + this.#recovery.lowering + lifted * 0.03;
            p.rotation.premultiply(rot);
        }
        const lean = shift.applyQuaternion(rot);
        parts[1].center.addScaledVector(lean, 0.5);
        parts[2].center.add(lean);
        // Reach for the cloth. Once held, the hands follow the shoulders,
        // rather than following the other athlete like a magnetic target.
        // As shoulders turn, the hands pull across the shoulder instead
        // of retracting toward the ribs. Only cloth joints transmit tension.
        const pivot = this.#kick?.pivot;
        const draw = pivot ? 0 : swing;
        const carry = pivot ? swing : 0;
        for (const side of ['left', 'right']) {
            const base = ARM[side];
            const sleeve = side === 'left';
            const target = this.holds[side]
                ? new Vector3(
                      0.32 + 0.35 * carry,
                      pivot ? 1.22 + gather * 0.7 - sweep * (sleeve ? 0.65 : 0.4) : 1.22,
                      (sleeve ? -0.24 : 0.24) + carry * this.#turnSide * 0.36,
                  )
                      .applyQuaternion(rot)
                      .add(origin)
                      .addScaledVector(this.#velocity, 0.085)
                : (this.gripTargets[side] ?? parts[base + 2].center);
            // Fold the sleeve arm out of the way and reach over the
            // shoulder. Keep both motors in our own frame during the pull.
            const depth = this.gripDepth[side] * (1 - turn) * (1 - swing);
            if (depth > 0) {
                const deep = sleeve ? new Vector3(0.23, 1.28, -0.32) : new Vector3(0.51, 1.49, 0.21);
                target.lerp(deep.applyQuaternion(rot).add(origin), depth);
            }
            if (this.holds[side]) target.addScaledVector(this.#pull, 0.42);
            const w = this.holds[side] ? 1 : this.reachWeight;
            parts[base + 2].center.lerp(target, w);
            parts[base + 1].center.lerp(parts[base].center.clone().lerp(target, 0.55), w * 0.8);
            if (draw > 0) {
                const sign = sleeve ? -1 : 1;
                const close = new Vector3(0.04, sleeve ? 1.08 : 1.34, sign * 0.21).applyQuaternion(rot).add(origin);
                const tuck = new Vector3(-0.2, 1.1, sign * 0.3).applyQuaternion(rot).add(origin);
                parts[base + 2].center.lerp(close, draw);
                parts[base + 1].center.lerp(tuck, draw);
            }
        }
        this.#recovery.adjust(parts);
        // Follow moving goals with the same velocity servo as a stationary
        // target. This changes only the commanded limb before contact.
        for (const side of ['left', 'right']) {
            const path = this.#paths[side];
            if (!path || this.#kick?.side === side) continue;
            const foot = LEG[side] + 2;
            const velocity = path.velocity.clone().clampLength(0, TUNING.aimSpeed).multiplyScalar(this.#control[side]);
            parts[foot].center.addScaledVector(velocity, 1 / JUDO_RIG.legs.positionGain);
            parts[foot - 1].center.addScaledVector(velocity, 0.5 / JUDO_RIG.legs.positionGain);
        }
        const before = this.momentum();
        // With both feet clear, steer limbs in the moving pelvis frame.
        const floating = !grounded && !this.#recovery.mode;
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
        const balance = !this.#recovery.mode ? this.#balanceFrame(grounded) : null;
        const motor = this.#rig.drive(parts, 0, UP, JUDO_RIG);
        if (balance) balance();
        // Cancel net servo thrust. Only the floor supplies locomotion.
        const traction = new Vector3();
        if (grounded && !this.#recovery.mode) {
            traction
                .copy(this.#velocity)
                .setY(0)
                .addScaledVector(before, -1 / this.#mass)
                .multiplyScalar(9 * DT * this.#mass)
                .clampLength(0, TUNING.traction * this.supportImpulse);
        }
        const correction = traction.sub(this.#recovery.mode === 'rise' ? motor.setY(0) : motor);
        for (const b of this.#bodies) {
            b.applyImpulse(correction.clone().multiplyScalar(b.mass() / this.#mass), true);
        }
        // Damped stance extension, entirely internal to the athlete.
        // Opposite impulses on one axis add no net linear or angular
        // momentum. Only contact with the mat can support the body.
        if (brace > 0) {
            const support = this.#bodies[this.#kick.side === 'right' ? 8 : 5];
            const pelvis = this.#bodies[0];
            const vy = this.#bodies.reduce((sum, b) => sum + b.mass() * b.linvel().y, 0) / this.#mass;
            const goal = HEIGHT - TUNING.pivotDrop + TUNING.pivotDrop * brace;
            const extension = clamp((goal - hip.y) * 56 - vy * 10, -8, 8);
            const j = new Vector3()
                .copy(hip)
                .sub(support.translation())
                .normalize()
                .multiplyScalar(extension * brace);
            pelvis.applyImpulse(j, true);
            support.applyImpulse(j.negate(), true);
        }
        return { passive: false };
    }

    // The pose servo can rearrange limbs but cannot turn the whole body
    // for free. Remove its net orbital impulse except what the actual
    // foot/mat load can support. External contacts are solved afterwards.
    #balanceFrame(grounded) {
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
            // A planted foot can balance only a finite torque against the mat.
            if (grounded) delta.sub(delta.clone().clampLength(0, this.supportImpulse * TUNING.supportRadius));
            const spin = delta.applyMatrix3(inertia.invert());
            this.#bodies.forEach((b, i) => b.applyImpulse(spin.clone().cross(r[i]).multiplyScalar(b.mass()), true));
        };
    }
    finish(state) {
        this.supportImpulse =
            normalImpulse(this.#world, this.#bodies[5].collider(0), this.#floor) +
            normalImpulse(this.#world, this.#bodies[8].collider(0), this.#floor);
        const center = this.#bodies[0].translation();
        this.#root.set(center.x, 0, center.z);
        if (state.passive) return;
        // Fall detection only observes physics; Recovery decides the rest.
        const down = this.onMat;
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

export class JudoMatch {
    #world;
    #floor;
    #player;
    #opponent;
    #ai = new JudoOpponent();
    #opponentMode;
    #links = [];
    #hook = null;
    #broken = null;
    get hooked() {
        return !!this.#hook;
    }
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
        this.#world.free();
        this.#hook = this.#broken = null;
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
                if (tension > TUNING.gripStrength || from.onMat || to.onMat || from.recovering || to.recovering) {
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

    #reap(cmd) {
        const a = this.#player,
            b = this.#opponent,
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
        // Capture only the selected low leg during the inward part of the arc.
        if (
            !this.#hook &&
            r.contact &&
            r.age > 0.11 &&
            foot.translation().y < 0.32 &&
            ankle.translation().y < 0.28 &&
            r.age < 0.85 &&
            this.#broken !== r.start &&
            gap.length() < 0.35
        ) {
            this.#hook = { start: r.start, rest: gap.clone(), active: false };
        }
        const hook = this.#hook;
        if (!hook) return;
        const error = gap.sub(hook.rest);
        if (error.length() > 0.4 || (hook.since && this.#time - hook.since > 0.4)) {
            this.#hook = null;
            this.#broken = r.start;
            return;
        }
        // Damped ankle tether. Rest separation is sampled at contact.
        const force = error
            .multiplyScalar(3600)
            .addScaledVector(new Vector3().copy(ankle.linvel()).sub(foot.linvel()), 95);
        const drag = r.drag.clone().setY(0);
        const strength = clamp((drag.length() - 0.09) / 0.35, 0, 1);
        hook.active = false;
        drag.normalize();
        if (strength > 0) {
            if (!hook.since) hook.since = this.#time;
            const load = strength * clamp(1 - (this.#time - hook.since - 0.22) / 0.18, 0, 1);
            hook.active = load > 0;
            force.addScaledVector(drag, -390 * load);
            force.y -= 315 * load;
            if (a.grounded() && (a.holds.left || a.holds.right)) {
                // A planted attacker can twist the jacket against the hooked
                // leg. Resolve the couple across the actual ankle/shoulder span,
                // with no net linear push and no prescribed landing.
                if (load > 0.15) b.loseSupport();
                const lever = drag.clone().multiplyScalar(460 * load * DT);
                const shoulder = new Vector3().copy(b.bodies[1].translation());
                shoulder.y += 0.2;
                b.bodies[1].applyImpulseAtPoint(lever, ankle.translation(), true);
                b.bodies[1].applyImpulseAtPoint(lever.negate(), shoulder, true);
            }
        }
        const impulse = force.clampLength(0, 2200).multiplyScalar(DT);
        foot.applyImpulse(impulse, true);
        ankle.applyImpulse(impulse.negate(), true);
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
        const a = this.#player.prepare({ ...controls, face: this.#opponent.root });
        const b = this.#opponent.prepare({ ...other, face: this.#player.root });
        this.#reap(playerCommand);
        const incoming = athletes.map((a) => -a.bodies[1].linvel().y);
        this.#world.step();
        this.#contacts(athletes, incoming);
        this.#player.finish(a);
        this.#opponent.finish(b);
        return this.snapshot();
    }

    snapshot() {
        return {
            time: this.#time,
            gripped: this.gripped,
            hooked: !!this.#hook,
            reaping: !!this.#hook?.active,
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
