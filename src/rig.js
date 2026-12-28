import * as THREE from 'three';
import { createMotionRig, driveMotionRig } from '../sdk/motion-matching.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion } from 'three';
import { solveTwoBone } from '../sdk/kinematics.js';
export const READY = RAPIER.init();
const Y = new Vector3(0, 1, 0);
export const HEIGHT = 0.96;
export const HZ = 120;
export const MITT_RADIUS = 0.11;
export const REST = new Vector3(0.18, -0.89, 0.155);
const SPINE = 0.48,
    HEAD = 0.27;
// Neck ball joint relative to the torso: swing tilts the head axis, twist turns it.
// 0.7 rad tilt / 1.0 rad turn keeps the athlete looking at the target through a
// kick without the head folding over or separating from the collar.
const NECK = Object.freeze({
    torso: 1,
    head: 2,
    swing: 0.7,
    twist: 1,
});
export class RigPose {
    static #rotation(axis, radians) {
        return new Quaternion().setFromAxisAngle(axis, radians);
    }
    static #aim(a, b) {
        return new Quaternion().setFromUnitVectors(Y, b.clone().sub(a).normalize());
    }
    static fromChannels(channels, side, proportion = 0.5, stride) {
        const [X, H, Z, LEAN, YAW, PIVOT, POLE, ROLL, SHIFT, GUARD] = channels;
        const TURN = RigPose.#rotation(Y, side * YAW);
        const BASE = new Vector3(SHIFT * 0.08, HEIGHT - 0.045 * SHIFT, -side * 0.11 * SHIFT);
        const TORSO = RigPose.#rotation(new Vector3(0, 0, 1), LEAN).multiply(RigPose.#rotation(Y, side * YAW * 0.72));
        const TOP = BASE.clone().add(Y.clone().applyQuaternion(TORSO).multiplyScalar(SPINE));
        const PARTS = [];
        function add(a, b, radius, parent, rotation = RigPose.#aim(a, b)) {
            PARTS.push({
                center: a.clone().lerp(b, 0.5),
                rotation,
                length: a.distanceTo(b),
                radius,
                parent,
                anchor: a,
            });
        }
        add(BASE.clone().add(new Vector3(0, -0.08)), BASE.clone().add(new Vector3(0, 0.08)), 0.145, -1, TURN);
        add(BASE, TOP, 0.145, 0, TORSO);
        add(TOP, TOP.clone().add(new Vector3(0, HEAD)), 0.119, 1, RigPose.#rotation(Y, side * 0.12 * YAW));
        for (const SIGN of [side, -side]) {
            const ATTACK = SIGN === side;
            const HIP = BASE.clone().add(new Vector3(0, 0, 0.1 * SIGN).applyQuaternion(TURN));
            const ANKLE = ATTACK ? new Vector3(X, HEIGHT + H, Z * side) : new Vector3(-0.12, 0.049, -side * 0.155);
            if (stride) {
                stride(ANKLE, SIGN, ATTACK);
            }
            const BEND = ATTACK
                ? new Vector3(1, Math.cos(POLE), side * Math.sin(POLE) * 1.7)
                : new Vector3(1, 0.4, -side * 0.22);
            const IK = solveTwoBone(HIP, ANKLE, BEND, 0.94 * proportion, 0.94 * (1 - proportion));
            const KNEE = new Vector3().copy(IK.joint),
                END = new Vector3().copy(IK.end);
            const I = PARTS.length;
            add(HIP, KNEE, 0.081, 0);
            add(KNEE, END, 0.063, I);
            const ROT = ATTACK
                ? RigPose.#rotation(new Vector3(1, 0, 0), side * ROLL).multiply(
                      RigPose.#rotation(new Vector3(0, 0, 1), -Math.PI / 2 + ROLL * 0.32),
                  )
                : RigPose.#rotation(Y, side * PIVOT).multiply(RigPose.#rotation(new Vector3(0, 0, 1), -Math.PI / 2));
            add(END, END.clone().add(Y.clone().applyQuaternion(ROT).multiplyScalar(0.18)), 0.057, I + 1, ROT);
        }
        for (const SIGN of [side, -side]) {
            const SHOULDER = TOP.clone().add(new Vector3(0, -0.05, SIGN * 0.19).applyQuaternion(TORSO));
            const ELBOW = SHOULDER.clone().add(
                new Vector3(0.11 - (SIGN === side ? 0.38 : 0) * GUARD, -0.26, SIGN * (0.06 + 0.21 * GUARD))
                    .normalize()
                    .multiplyScalar(0.29),
            );
            const WRIST = ELBOW.clone().add(
                new Vector3(0.16 - (SIGN === side ? 0.4 : 0) * GUARD, 0.26 - 0.22 * GUARD, SIGN * 0.06)
                    .normalize()
                    .multiplyScalar(0.26),
            );
            const I = PARTS.length;
            add(SHOULDER, ELBOW, 0.056, 1);
            add(ELBOW, WRIST, 0.05, I);
            add(WRIST, WRIST.clone().add(new Vector3(0.065, 0.062)), 0.065, I + 1);
        }
        return PARTS;
    }
}
export class RigTrial {
    static run(samples, side, target, options = {}) {
        const WORLD = new RAPIER.World(new Vector3(0, -9.81));
        try {
            WORLD.timestep = 1 / HZ;
            const START = RigPose.fromChannels([REST.x, REST.y, REST.z, 0, 0, 0, 0, 0, 0, 0], side, options.proportion);
            const MAT = WORLD.createCollider(
                RAPIER.ColliderDesc.cuboid(4, 0.04, 4).setTranslation(0, -0.04, 0).setCollisionGroups(0x20001),
            );
            const BALL = options.ball
                ? WORLD.createRigidBody(
                      RAPIER.RigidBodyDesc.dynamic()
                          .setTranslation(target.x, target.y + HEIGHT, target.z)
                          .setGravityScale(0)
                          .setLinvel(0, 0, options.speed ?? 0)
                          .setCcdEnabled(true),
                  )
                : null;
            const SHAPE = RAPIER.ColliderDesc.ball(MITT_RADIUS).setCollisionGroups(0x40001);
            const PAD = BALL
                ? WORLD.createCollider(SHAPE.setMass(0.32).setRestitution(0.42), BALL)
                : WORLD.createCollider(SHAPE.setTranslation(target.x, target.y + HEIGHT, target.z).setSensor(true));
            const rig = new PhysicalRig(WORLD, START);
            const BODIES = rig.bodies;
            const FRAMES = [];
            let errorZ = 0,
                velocityZ = 0;
            for (const SAMPLE of samples) {
                const TICK = FRAMES.length;
                const CHEST = BODIES[1];
                if (options.impulse && TICK === (options.tick ?? 12)) {
                    CHEST.applyImpulse(new Vector3(0, 0, options.impulse), true);
                }
                const OBS = { errorZ, velocityZ: velocityZ + (CHEST.linvel().z - (FRAMES.at(-1)?.vz ?? 0)) };
                const {
                    channels: CHANNELS,
                    phase: PHASE,
                    pad: POINT_TARGET = target,
                    residual: RESIDUAL = 0,
                    id: ID,
                } = typeof SAMPLE === 'function' ? SAMPLE(OBS) : SAMPLE;
                if (!BALL) {
                    PAD.setTranslation(new Vector3(POINT_TARGET.x, POINT_TARGET.y + HEIGHT, POINT_TARGET.z));
                }

                const GOALS = RigPose.fromChannels(CHANNELS, side, options.proportion);
                rig.drive(GOALS, RESIDUAL);
                WORLD.step();
                const LAST = errorZ;
                errorZ = CHEST.translation().z - GOALS[1].center.z;
                velocityZ = (errorZ - LAST) * HZ;
                const PARTS = BODIES.map((b, i) => ({
                    p: b.translation(),
                    q: b.rotation(),
                    length: START[i].length,
                    radius: START[i].radius,
                }));
                const FOOT = new Vector3().copy(PARTS[5].p);
                FOOT.y -= HEIGHT;
                const SUPPORT = BODIES[8].collider(0);
                const POINT = BALL
                    ? new Vector3().copy(BALL.translation()).sub(new Vector3(0, HEIGHT, 0))
                    : POINT_TARGET;
                const CONTACT = BALL
                    ? PAD.contactCollider(BODIES[5].collider(0), 0.003) != null
                    : WORLD.intersectionPair(PAD, BODIES[5].collider(0));
                const COM = new Vector3();
                let mass = 0;
                for (const B of BODIES) {
                    COM.addScaledVector(B.translation(), B.mass());
                    mass += B.mass();
                }
                COM.divideScalar(mass);
                FRAMES.push({
                    parts: PARTS,
                    errorZ,
                    vz: CHEST.linvel().z,
                    pad: POINT,
                    ballSpeed: BALL?.linvel().x ?? 0,
                    id: ID,
                    residual: RESIDUAL,
                    com: COM,
                    foot: FOOT,
                    aim: new Vector3(CHANNELS[0], CHANNELS[1], CHANNELS[2] * side),
                    phase: PHASE,
                    hit: CONTACT,
                    grounded: SUPPORT.contactCollider(MAT, 0.015) != null,
                    error: FOOT.distanceTo(POINT),
                });
            }
            return FRAMES;
        } finally {
            WORLD.free();
        }
    }
}
export class NeckPoseProjection {
    #qTorso = new Quaternion();
    #qHead = new Quaternion();
    #qRel = new Quaternion();
    #qTwist = new Quaternion();
    #qSwing = new Quaternion();
    #qInverse = new Quaternion();
    #axis = new Vector3();
    #pivot = new Vector3();
    #point = new Vector3();
    static #wrap(angle) {
        return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
    }

    // Keep the published neck inside its ball-joint cone: the head can tilt by
    // NECK.swing and turn by NECK.twist relative to the torso. The projection edits
    // only the head pair of a pose parts array and preserves the joint pivot, so the
    // simulation step and its trained motion data stay untouched.
    // Link lengths default to the shared rig; callers using another trained rig
    // (the showcase actor reads src/controller.json) pass its actual link lengths.
    project(parts, spine = SPINE, headLength = HEAD) {
        const torso = parts[NECK.torso],
            head = parts[NECK.head];
        const T = torso[1],
            H = head[1];
        this.#qTorso.set(T.x, T.y, T.z, T.w);
        this.#qHead.set(H.x, H.y, H.z, H.w);
        this.#qRel.copy(this.#qTorso).invert().multiply(this.#qHead);
        const twist = NeckPoseProjection.#wrap(2 * Math.atan2(this.#qRel.y, this.#qRel.w));
        this.#qTwist.set(0, Math.sin(twist / 2), 0, Math.cos(twist / 2));
        this.#qSwing.copy(this.#qRel).multiply(this.#qInverse.copy(this.#qTwist).invert());
        let w = this.#qSwing.w,
            x = this.#qSwing.x,
            z = this.#qSwing.z;
        if (w < 0) {
            w = -w;
            x = -x;
            z = -z;
        }
        const spread = Math.hypot(x, z);
        const swing = 2 * Math.atan2(spread, w);
        if (swing <= NECK.swing && Math.abs(twist) <= NECK.twist) return parts;
        this.#axis.set(spread > 1e-6 ? x / spread : 1, 0, spread > 1e-6 ? z / spread : 0);
        const clampedSwing = Math.min(swing, NECK.swing),
            clampedTwist = Math.max(-NECK.twist, Math.min(NECK.twist, twist));
        this.#qSwing.set(
            this.#axis.x * Math.sin(clampedSwing / 2),
            0,
            this.#axis.z * Math.sin(clampedSwing / 2),
            Math.cos(clampedSwing / 2),
        );
        this.#qTwist.set(0, Math.sin(clampedTwist / 2), 0, Math.cos(clampedTwist / 2));
        this.#qHead.copy(this.#qTorso).multiply(this.#qSwing).multiply(this.#qTwist);
        const base = torso[0];
        this.#pivot.set(0, spine / 2, 0).applyQuaternion(this.#qTorso);
        this.#pivot.set(base.x + this.#pivot.x, base.y + this.#pivot.y, base.z + this.#pivot.z);
        this.#point
            .set(0, headLength / 2, 0)
            .applyQuaternion(this.#qHead)
            .add(this.#pivot);
        head[0] = { x: this.#point.x, y: this.#point.y, z: this.#point.z };
        head[1] = { x: this.#qHead.x, y: this.#qHead.y, z: this.#qHead.z, w: this.#qHead.w };
        return parts;
    }
}
export class PhysicalRig {
    #bodies;
    constructor(world, start, both = false, groups) {
        const RIG = start.map((p, i) => ({
            name: 'body' + i,
            parent: p.parent,
            length: p.length,
            radius: p.radius,
            anchor: p.anchor.toArray(),
            rest: [...p.center.toArray(), ...p.rotation.toArray()],
            mass: i < 2 ? 8 : 2,
            groups: groups ? groups(i) : i === 5 || (both && i === 8) ? 0x10006 : 0x10002,
        }));
        this.#bodies = createMotionRig({ world, rig: RIG, rapier: RAPIER, three: THREE }).bodies;
    }
    // Stable borrowed handle view for Fighter/Recovery and the GameKit motor.
    // Only this owner changes registry membership (rebind preserves identity).
    // Avoid per-step copies/proxies around Rapier engine handles.
    get bodies() {
        return this.#bodies;
    }
    rebind(world) {
        for (let i = 0; i < this.#bodies.length; i++) this.#bodies[i] = world.getRigidBody(this.#bodies[i].handle);
    }
    static motorProfile(positionGain, rotationGain, damping, angularBlend, limit) {
        return Object.freeze({ positionGain, rotationGain, damping, angularBlend, limit });
    }
    drive(goals, residual, axis, options) {
        const bodies = this.#bodies;
        const total = new Vector3();
        function drive(start, end, profile) {
            driveMotionRig(
                start === 0 && end === bodies.length ? bodies : bodies.slice(start, end),
                start === 0 && end === goals.length ? goals : goals.slice(start, end),
                {
                    ...profile,
                    adjust(index, control) {
                        const i = start + index;
                        if (i === 1 && !axis) {
                            control.z *= 0.12;
                        }
                        if (i === 1 || i === 0) {
                            const FORCE = i === 1 ? residual : -residual;
                            if (axis) {
                                control.addScaledVector(axis, FORCE);
                            } else {
                                control.z += FORCE;
                            }
                        }
                        if (options) {
                            control.clampLength(0, profile.limit * bodies[i].mass());
                            total.add(control);
                        }
                    },
                },
            );
        }
        if (!options) drive(0, bodies.length);
        else {
            drive(0, 2, options.core);
            drive(2, 3, options.neck);
            drive(3, 9, options.legs);
            for (const start of [9, 12]) {
                drive(start, start + 2, options.arm);
                drive(start + 2, start + 3, options.hand);
            }
        }
        return total;
    }
}
