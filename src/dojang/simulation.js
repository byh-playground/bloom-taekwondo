import { ATTACKS, MOVE_SPEED, COMBO_WINDOW, AttackBuffer, createPoise, damageFor, strikeRate } from './combat.js';
import { createRecovery } from './recovery.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion } from 'three';
import { createLatentMatcher, createMotionNetwork, createMotionController } from '../../sdk/motion-matching.js';
import { CLIPS } from '../clips.js';
import { condition } from '../taekwondo.js';
import { pose, createRig, driveRig, HEIGHT, HZ } from '../rig.js';
import brain from '../controller.json' with { type: 'json' };
const { reaction: RESPONSE, footwork: FOOTWORK, strike: MODEL } = brain;

const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const UP = V(0, 1, 0),
    CENTER = V(0.58, 1.29, 0),
    DT = 1 / HZ;
const LIMIT = (x, a, b) => Math.max(a, Math.min(b, x));
const CORRECT = brain.correction && createMotionNetwork(brain.correction, 2, 1);
const LMM = createLatentMatcher(MODEL);
const CONTROL = createMotionNetwork(MODEL.policy, 2, 1);
const PLANT = createMotionNetwork(RESPONSE.plant, 5, 1);
const TRANSITION = createMotionNetwork(RESPONSE.transition, 4, 2);
const REACTION = createMotionNetwork(RESPONSE.reaction, 4, 3);
const DRIVE = createMotionNetwork(FOOTWORK.drive, 5, 2);
const STRIDE = createMotionNetwork(FOOTWORK.stride, 7, 7);
const BALANCE = createMotionNetwork(FOOTWORK.balance, 8, 4);
const REST = [0.18, -0.89, 0.155, 0.04, 0, 0, 0, 0, 0, 0.6];
const GRAVITY = 9.81;
function height(y, vy, t) {
    return Math.max(0, y + vy * t - (GRAVITY * t * t) / 2);
}

// Each athlete owns the same trained movement, strike and recovery controller.
const MATCH = Object.freeze({ health: 100, duration: 30, firstAttack: 3, attackInterval: 1.25, koSeconds: 1.5 });
// Motors follow the measured pelvis instead of anchoring to an invisible root.
// Bounded velocity corrections per tick. Distal joints trail the weight shift.
const motorProfile = (positionGain, rotationGain, damping, angularBlend, limit) =>
    Object.freeze({ positionGain, rotationGain, damping, angularBlend, limit });
const ACTIVE_RIG = Object.freeze({
    core: motorProfile(24, 42, 0.23, 0.18, 0.85),
    neck: motorProfile(11, 20, 0.06, 0.055, 0.45),
    legs: motorProfile(31, 62, 0.33, 0.3, 2.8),
    arm: motorProfile(10, 19, 0.065, 0.05, 0.36),
    hand: motorProfile(7, 12, 0.035, 0.03, 0.25),
});
const STRIKE_RIG = Object.freeze({
    ...ACTIVE_RIG,
    legs: motorProfile(43, 96, 0.6, 0.65, 12),
    core: motorProfile(35, 76, 0.42, 0.4, 6),
});
const COMBAT = Object.freeze({
    lead: 0.025,
    impulseGain: 0.24,
    minImpulseSpeed: 1.5,
    maxImpulseSpeed: 2.8,
    traction: 18,
});
function physicalContact(world, foot, pads, contact) {
    let hit = null;
    for (const pad of pads) {
        world.contactPair(foot, pad, (manifold, flipped) => {
            let impulse = 0;
            for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i);
            if (impulse <= (hit?.impulse ?? 0) || !manifold.numSolverContacts()) return;
            const point = V().copy(manifold.solverContactPoint(0));
            const direction = V()
                .copy(manifold.normal())
                .multiplyScalar(flipped ? -1 : 1);
            direction.y = LIMIT(direction.y + (contact.incoming.y / Math.max(1, contact.speed)) * 0.2, 0.06, 0.45);
            direction.normalize();
            hit = { body: pad.parent(), point, direction, impulse, speed: contact.speed };
        });
    }
    return hit;
}
function createWorld() {
    const world = new RAPIER.World(V(0, -GRAVITY));
    world.timestep = DT;
    const groups = 0x20005;
    const floor = world.createCollider(
        RAPIER.ColliderDesc.cuboid(8, 0.05, 8).setTranslation(0, -0.05, 0).setCollisionGroups(groups),
    );
    for (const sign of [-1, 1]) {
        world.createCollider(
            RAPIER.ColliderDesc.cuboid(0.12, 3, 4)
                .setTranslation(sign * 4.12, 3, 0)
                .setCollisionGroups(groups),
        );
        world.createCollider(
            RAPIER.ColliderDesc.cuboid(5, 3, 0.12)
                .setTranslation(0, 3, sign * 3.12)
                .setCollisionGroups(groups),
        );
    }
    return { world, floor };
}

class CheckpointMotion {
    #controller = createMotionController(brain.model);
    #goal = null;
    #steps = [];
    start(goal) {
        this.#goal = goal;
        this.#steps = [];
        return this.#controller.start(goal);
    }
    step(dt) {
        this.#steps.push(dt);
        return this.#controller.step(dt);
    }
    capture() {
        return { goal: this.#goal, steps: this.#steps };
    }
    load(d) {
        this.#goal = d.goal;
        this.#steps = d.steps;
        if (d.goal) {
            this.#controller.start(d.goal);
            for (const dt of d.steps) this.#controller.step(dt);
        }
    }
}
function createFighter({ world: WORLD, floor: FLOOR, pace, startX, facing = 0, target, groups }) {
    const fullBody = new CheckpointMotion();
    const PLANTS = [null, null];
    const ROOT = V(startX),
        VELOCITY = V();
    const START = pose(REST, 1);
    const startRotation = new Quaternion().setFromAxisAngle(UP, facing);
    for (const P of START) {
        P.center.applyQuaternion(startRotation).add(ROOT);
        P.anchor.applyQuaternion(startRotation).add(ROOT);
        P.rotation.premultiply(startRotation);
    }
    const BODIES = createRig(WORLD, START, true, groups);
    const RECOVERY = createRecovery(ROOT, VELOCITY, BODIES, FLOOR, pace, HZ);
    const MASS = BODIES.reduce((sum, body) => sum + body.mass(), 0);
    let airborne = false;
    const poise = createPoise();
    let combo = '',
        comboUntil = 0,
        previousKick = null,
        wasRecovering = false;
    function trackRoot() {
        const hip = BODIES[0].translation();
        ROOT.x = hip.x;
        ROOT.z = hip.z;
        if (airborne) ROOT.y = Math.max(0, hip.y - HEIGHT);
    }
    function cancelAction() {
        action = null;
        buffer.clear();
        combo = '';
        previousKick = null;
        jump = 0;
        PLANTS.fill(null);
        VELOCITY.set(0, 0, 0);
        airborne = false;
        ROOT.y = 0;
    }
    function receiveImpact(hit, knockout, force = false) {
        buffer.clear();
        if (RECOVERY.mode && !knockout) return;
        const broken = poise.hit(hit.damage, knockout || force);
        const scale = broken ? 1 : ATTACKS[hit.kind].impulse;
        // Rapier's collision already applied an impulse. Apply only the residual
        // arcade impulse at the contact point so the actual joints receive torque.
        const desired =
            MASS * LIMIT(hit.speed * COMBAT.impulseGain, COMBAT.minImpulseSpeed, COMBAT.maxImpulseSpeed) * scale;
        const extra = Math.max(0, desired - hit.impulse);
        const local = Math.min(extra, hit.body.mass() * 9);
        hit.body.applyImpulseAtPoint(hit.direction.clone().multiplyScalar(local), hit.point, true);
        // Distribute the remainder across the articulated mass instead of giving
        // a light head or limb an explosively large instantaneous velocity.
        for (const B of BODIES) {
            B.applyImpulse(hit.direction.clone().multiplyScalar(((extra - local) * B.mass()) / MASS), true);
        }
        if (broken) {
            cancelAction();
            RECOVERY.impact(knockout);
        }
    }
    const buffer = new AttackBuffer();
    let action = null,
        inputClock = 0,
        yaw = facing,
        gait = 0,
        clock = 0,
        hits = 0,
        seq = 0,
        jump = 0,
        last = null,
        lateral = 0,
        rate = 0,
        landing = 0,
        airCount = 0;
    function axis() {
        return V(Math.sin(yaw), 0, Math.cos(yaw));
    }
    function aim(point, side, c, t) {
        const RANGE = Math.hypot(point.x - ROOT.x, point.z - ROOT.z);
        const FORWARD = V(Math.cos(yaw), 0, -Math.sin(yaw));
        const D = V().copy(point).sub(ROOT);
        const LEAD = VELOCITY.clone().setY(0).multiplyScalar(Math.min(t, 0.14));
        const X = Math.max(0, D.dot(FORWARD) - LEAD.dot(FORWARD));
        const Z = D.sub(LEAD).dot(axis()) * side;
        const Y = point.y - HEIGHT - height(ROOT.y, VELOCITY.y, t);
        return condition(
            c,
            LIMIT(action?.phase ?? 0, 0, 1),
            LIMIT(Math.max(X, RANGE * 0.68), 0.22, 1.13),
            LIMIT(Y, -0.3, 0.86),
            LIMIT(Z, -0.53, 0.53),
        );
    }
    function begin({ target: point, kind }) {
        const profile = ATTACKS[kind];
        const linked = clock <= comboUntil && previousKick;
        if (!linked) combo = '';
        yaw = Math.atan2(ROOT.z - point.z, point.x - ROOT.x);
        const LOAD = LIMIT(
            0.5 + Math.sin(gait) * Math.min(0.25, Math.hypot(VELOCITY.x, VELOCITY.z) * 0.1) + lateral,
            0.04,
            0.96,
        );
        const OPTIONS = [];
        for (const SIDE of [1, -1]) {
            for (const [I, C] of CLIPS.entries()) {
                const Q = aim(point, SIDE, I, (C.durationMs * C.contact) / profile.rate);
                const M = LMM.project([...Q, SIDE === 1 ? 1 - LOAD : LOAD, lateral * SIDE, rate * SIDE]);
                const variety = linked
                    ? (SIDE !== previousKick.side ? 0.045 : 0) +
                      (I !== previousKick.index ? 0.035 : 0) +
                      (profile.preferred.includes(C.id) ? 0.025 : 0)
                    : kind === 'heavy' && profile.preferred.includes(C.id)
                      ? 0.035
                      : 0;
                OPTIONS.push({ ...M, score: M.score + variety, side: SIDE, clip: C, index: I });
            }
        }
        const CHOICE = OPTIONS.sort((a, b) => b.score - a.score)[0];
        // Continuous search selects the kick and leg. The shared body decoder supplies the canonical guard.
        const motion = fullBody.start(brain.goals[CHOICE.index]);
        if (motion.id !== CHOICE.clip.id) throw Error('동작 모델과 기술 순서 불일치');
        const offset =
            brain.correction && ROOT.y === 0 && Math.abs(VELOCITY.z) < 0.45 && !jump
                ? LIMIT(CORRECT([Math.hypot(ROOT.x - point.x, ROOT.z - point.z), point.y])[0], -0.12, 0.12)
                : 0;
        point = { ...point, y: point.y + offset * brain.gain };
        action = {
            kind,
            profile,
            duration: motion.durationMs,
            ...CHOICE,
            phase: 0,
            hit: false,
            point,
            id: ++seq,
            air: ROOT.y > 0.01,
        };
        combo = (combo + (kind === 'light' ? '평' : '강')).slice(-10);
        comboUntil = clock + CHOICE.clip.durationMs / profile.rate + COMBO_WINDOW;
        previousKick = CHOICE;
        last = { kind, id: seq, label: CHOICE.clip.label, side: CHOICE.side, hit: false, air: action.air };
    }
    const REFERENCE = [V(), V()];
    let risk = 0,
        ready = 1,
        feedbackTicks = 0;
    // Compare commanded momentum to measured momentum. Joint impulses cancel in the sum.
    function momentum() {
        const M = V();
        for (const B of BODIES) {
            M.addScaledVector(B.linvel(), B.mass());
        }
        return M.setY(0);
    }
    function feedback(axis) {
        const P = BODIES[0],
            C = BODIES[1];
        const X = LIMIT(P.translation()[axis] - REFERENCE[0][axis], -0.26, 0.26);
        const Y = LIMIT(C.translation()[axis] - REFERENCE[1][axis], -0.31, 0.31);
        const D = LIMIT(C.linvel()[axis] - VELOCITY[axis], -7, 7);
        return REACTION([X, Y, D, Number(ROOT.y > 0)]);
    }
    let elapsed = Infinity;
    function prepare(input) {
        clock += DT;
        elapsed += DT;
        if (wasRecovering && !RECOVERY.mode) poise.restored();
        wasRecovering = Boolean(RECOVERY.mode);
        poise.tick(DT, wasRecovering);
        if (!action && clock > comboUntil) {
            combo = '';
            previousKick = null;
        }
        trackRoot();
        const { body: BAG, pads } = target();
        const ASSIST = RECOVERY.update();
        if (RECOVERY.passive()) {
            RECOVERY.coast();
            return { passive: true };
        }
        const RUN = Math.min(1, Math.hypot(VELOCITY.x, VELOCITY.z) / MOVE_SPEED);
        const SUPPORT = LIMIT(lateral * 10, -1, 1);
        const LAUNCH = jump > 0 && ROOT.y === 0 && !RECOVERY.mode && !airborne;
        if (LAUNCH) {
            VELOCITY.y = LIMIT(DRIVE([0, 0, 1, RUN, SUPPORT])[1], 4, 5.3);
            airborne = true;
            for (const B of BODIES) B.applyImpulse(V(0, VELOCITY.y * B.mass(), 0), true);
            landing = 0;
            jump = 0;
            airCount++;
        }
        jump = Math.max(0, jump - DT);
        const FX = feedbackTicks > 0 ? feedback('x') : [0, 0, 0];
        const FZ = feedbackTicks > 0 ? feedback('z') : [0, 0, 0];
        risk = LIMIT(Math.max(FX[2], FZ[2]), 0, 1);
        if (
            !RECOVERY.mode &&
            buffer.peek(inputClock) &&
            (!action || (action.phase > action.clip.contact + 0.12 && ready > 0.5)) &&
            risk < 0.45
        ) {
            action = null;
            begin(buffer.take(inputClock));
        }
        const SPEED = action ? (ROOT.y > 0 ? 1.65 : 0.95) : MOVE_SPEED;
        const WANT = ASSIST ?? V(input.x, 0, input.z).clampLength(0, 1).multiplyScalar(SPEED);
        function accelerate(error) {
            if (Math.abs(error) < 0.01) {
                return error;
            }
            const DV = DRIVE([error, Number(ROOT.y > 0), 0, RUN, SUPPORT])[0];
            return LIMIT(DV, Math.min(0, error), Math.max(0, error));
        }
        VELOCITY.x += accelerate(WANT.x - VELOCITY.x);
        VELOCITY.z += accelerate(WANT.z - VELOCITY.z);
        const BAG_POS = V().copy(BAG.translation());
        landing = Math.max(0, landing - DT);
        if (airborne && !LAUNCH) {
            VELOCITY.y = BODIES[0].linvel().y;
            if (VELOCITY.y < 0 && [5, 8].some((i) => FLOOR.contactCollider(BODIES[i].collider(0), 0.005))) {
                airborne = false;
                ROOT.y = 0;
                VELOCITY.y = 0;
                landing = 0.16;
            }
        }
        const WALK = Math.hypot(VELOCITY.x, VELOCITY.z);
        gait += WALK * DT * 6.7;
        const SIDE = action?.side ?? 1;
        let channels = REST.slice();
        if (action) {
            const A = action;
            A.air ||= ROOT.y > 0.01;
            last.air = A.air;
            const T = Math.max(0, ((A.clip.contact - A.phase) * A.clip.durationMs) / A.profile.rate);
            const Q = aim(A.point, SIDE, A.index, T);
            A.state = LMM.advance(A.state, Q);
            channels = LMM.sample(A.state);
        } else {
            const DIRECTION = Math.atan2(ROOT.z - BAG_POS.z, BAG_POS.x - ROOT.x);
            yaw += Math.atan2(Math.sin(DIRECTION - yaw), Math.cos(DIRECTION - yaw)) * 0.125;
        }
        const ORIGIN = ROOT.clone();
        if (!RECOVERY.mode) ORIGIN.addScaledVector(VELOCITY.clone().setY(0), COMBAT.lead);
        const ROT = new Quaternion().setFromAxisAngle(UP, yaw);
        const MOVE = VELOCITY.clone().setY(0).applyQuaternion(ROT.clone().invert());
        const [WEIGHT, RELEASE] = action ? TRANSITION([action.phase, RUN, Number(ROOT.y > 0), risk]) : [0, 1];
        const BLEND = LIMIT(WEIGHT, 0, 1);
        ready = RELEASE;
        // Body feedback in the character frame, measured before setting this tick's targets.
        const LOCAL = ROT.clone().invert();
        const OFFSET = V().copy(BODIES[1].translation()).sub(BODIES[0].translation()).applyQuaternion(LOCAL);
        const ERROR = V().copy(BODIES[0].translation()).sub(ROOT).applyQuaternion(LOCAL);
        const DRIFT = V().copy(BODIES[0].linvel()).sub(VELOCITY).applyQuaternion(LOCAL);
        const [DX, DY, DZ, LEAN] =
            landing > 0
                ? BALANCE([
                      landing / 0.16,
                      LIMIT(ERROR.z, -0.18, 0.18),
                      LIMIT(ERROR.x, -0.18, 0.18),
                      LIMIT(ERROR.y - HEIGHT + 0.016, -0.15, 0.15),
                      LIMIT(DRIFT.z, -3, 3),
                      LIMIT(DRIFT.x, -3, 3),
                      LIMIT(DRIFT.y, -5, 5),
                      LIMIT(OFFSET.x, -0.1, 0.1),
                  ])
                : [0, 0, 0, 0];
        const CORRECTION = V(DX, DY, DZ)
            .multiplyScalar(0.1 * (1 - BLEND))
            .applyQuaternion(ROT);
        const STEPS = [1, -1].map((sign) =>
            STRIDE([
                sign * Math.sin(gait),
                sign * Math.cos(gait),
                MOVE.x / MOVE_SPEED,
                MOVE.z / MOVE_SPEED,
                WALK / MOVE_SPEED,
                ROOT.y,
                VELOCITY.y / 5,
            ]),
        );
        const DROP = LIMIT(STEPS[0][5], 0, 0.1) * (1 - BLEND);
        for (const I of [3, 4, 5, 8, 9]) {
            channels[I] = REST[I] + (channels[I] - REST[I]) * BLEND;
        }
        if (!action && !RECOVERY.mode) {
            const weight = Math.sin(clock * 4.4) * (1 - RUN) + Math.sin(gait) * RUN;
            channels[3] += 0.065 * weight;
            channels[4] += 0.11 * weight;
            channels[9] += 0.09 * weight;
        }
        channels[3] += LEAN * 0.1 * (1 - BLEND);
        channels[4] += SIDE * STEPS[0][6] * (1 - BLEND);
        channels[3] += RECOVERY.lean;
        const PARTS = pose(channels, SIDE, 0.5, (ankle, sign, attack) => {
            const INDEX = sign === 1 ? 0 : 1;
            const [X, Z, LIFT, TUCK, CONTACT] = STEPS[INDEX];
            const STANCE = V(0.135 * sign + X, 0.065 + Math.max(0, LIFT) + DROP, 0.158 * sign + Z);
            // Predict retained world offset directly. The previous output is the next memory.
            const GOAL = STANCE.clone().applyQuaternion(ROT).add(ORIGIN);
            const DELTA = (PLANTS[INDEX] ?? GOAL).clone().sub(GOAL);
            function retain(d) {
                const Q = [CONTACT, RUN, ROOT.y, BLEND, LIMIT(d, -0.24, 0.24)];
                const POS = PLANT(Q)[0];
                Q[4] *= -1;
                return (POS - PLANT(Q)[0]) / 16;
            }
            const HOLD = V(retain(DELTA.x), 0, retain(DELTA.z));
            PLANTS[INDEX] = GOAL.add(HOLD);
            STANCE.add(HOLD.applyQuaternion(LOCAL));
            if (!attack && ROOT.y > 0) {
                ankle.y += Math.max(0, TUCK);
            }
            STANCE.y += RECOVERY.mode === 'rise' ? RECOVERY.lowering : 0;
            STANCE.x += RECOVERY.footOffset;
            ankle.lerp(STANCE, 1 - BLEND);
            // Chamber the leg before extending, leaving room for the knee at close range.
            if (attack && action && !action.air) {
                const range = Math.hypot(action.point.x - ROOT.x, action.point.z - ROOT.z);
                const p = action.phase / action.clip.contact;
                if (range < 0.8 && p < 1.12) {
                    const weight =
                        LIMIT((0.8 - range) / 0.1, 0, 1) *
                        LIMIT((p - 0.16) / 0.3, 0, 1) *
                        LIMIT((1.12 - p) / 0.12, 0, 1);
                    const reach = LIMIT((p - 0.68) / 0.23, 0, 1);
                    ankle.x += (range - 0.43 + reach * 0.64 - ankle.x) * weight;
                    ankle.y += (action.point.y - ankle.y) * weight;
                }
            }
        });
        if (SIDE < 0) {
            for (let i = 3; i < 6; i++) {
                [PARTS[i], PARTS[i + 3]] = [PARTS[i + 3], PARTS[i]];
            }
            for (let i = 9; i < 12; i++) {
                [PARTS[i], PARTS[i + 3]] = [PARTS[i + 3], PARTS[i]];
            }
        }
        if (action) {
            const f = fullBody.step((strikeRate(action) * DT * action.duration) / action.clip.durationMs);
            const q = new Quaternion();
            for (const i of [1, 2, 9, 10, 11, 12, 13, 14]) {
                const source = SIDE === 1 || i < 9 ? i : i < 12 ? i + 3 : i - 3;
                q.fromArray(f.pose, source * 7 + 3);
                if (SIDE < 0) {
                    q.x *= -1;
                    q.y *= -1;
                }
                PARTS[i].rotation.slerp(q, BLEND * brain.guard);
            }
        }
        const AXIS = axis();
        for (const P of PARTS) {
            P.center.applyQuaternion(ROT).add(ORIGIN);
            P.center.y -= 0.016 + DROP + RECOVERY.lowering;
            P.center.add(CORRECTION);
            P.rotation.premultiply(ROT);
        }
        REFERENCE[0].copy(PARTS[0].center);
        REFERENCE[1].copy(PARTS[1].center);
        if (feedbackTicks > 0) {
            const SHIFT = V(FX[0], 0, FZ[0]).multiplyScalar(0.125);
            const BRACE = V(FX[1], 0, FZ[1]).multiplyScalar(0.125);
            for (const [I, P] of PARTS.entries()) {
                if (I === 5 || I === 8) {
                    continue;
                }
                P.center.add(SHIFT);
                if (I === 1 || I === 2 || I >= 9) {
                    P.center.add(BRACE);
                }
            }
        }
        RECOVERY.adjust(PARTS);
        const beforeDrive = momentum();
        const motor = driveRig(
            BODIES,
            PARTS,
            LIMIT(CONTROL([lateral, rate])[0], -10, 10),
            AXIS,
            action || landing > 0 ? STRIKE_RIG : ACTIVE_RIG,
        );
        // Pose motors articulate limbs without creating a net horizontal
        // force. Grounded gait supplies a bounded traction impulse.
        const traction = V();
        const supported = [5, 8].some((i) => FLOOR.contactCollider(BODIES[i].collider(0), 0.035));
        if (supported && !airborne) {
            traction
                .copy(VELOCITY)
                .setY(0)
                .sub(beforeDrive.divideScalar(MASS))
                .clampLength(0, COMBAT.traction * DT)
                .multiplyScalar(MASS);
        }
        // While standing or airborne, gravity and floor contacts supply
        // the vertical support. Allow vertical assistance during supported landing and get-up.
        const correction = traction.sub(RECOVERY.mode === 'rise' || (landing > 0 && supported) ? motor.setY(0) : motor);
        for (const B of BODIES) B.applyImpulse(correction.clone().multiplyScalar(B.mass() / MASS), true);
        const FOOT = BODIES[SIDE === 1 ? 5 : 8];
        const INCOMING = V().copy(FOOT.linvel()).sub(BAG.linvel());
        const BEFORE = momentum();
        return {
            before: BEFORE,
            incoming: INCOMING,
            foot: FOOT,
            targetPosition: BAG_POS,
            parts: PARTS,
            axis: AXIS,
            pads,
        };
    }
    function finish({ before, incoming, foot, targetPosition, parts, axis, pads, passive }) {
        trackRoot();
        if (passive) return null;
        const CHANGE = momentum().sub(before);
        const IMPULSE = CHANGE.length();
        feedbackTicks = IMPULSE > 13 ? 24 : Math.max(0, feedbackTicks - 1);
        const DIFF = V().copy(BODIES[1].translation()).sub(parts[1].center).dot(axis);
        rate = (DIFF - lateral) * HZ;
        lateral = DIFF;
        let hit = null;
        if (action) {
            const A = action;
            const POINT = V().copy(foot.translation());
            const NORMAL = targetPosition.clone().sub(POINT).setY(0).normalize();
            const APPROACH = incoming.dot(NORMAL);
            const eligible =
                !A.hit && A.phase > 0.34 && POINT.y > 0.54 && A.phase < A.clip.contact + 0.1 && APPROACH > 0.45;
            const collider = foot.collider(0);
            if (!A.hit) {
                if (
                    eligible &&
                    pads.some((pad) => pad.contactCollider(collider, 0.005)) &&
                    (!A.contact || clock > A.contact.until || APPROACH > A.contact.speed)
                ) {
                    A.contact = { speed: APPROACH, incoming: incoming.clone(), until: clock + 2 * DT };
                }
                if (A.contact && clock <= A.contact.until) {
                    hit = physicalContact(WORLD, collider, pads, A.contact);
                }
            }
            if (hit) {
                hit.kind = A.kind;
                hit.damage = damageFor(A.kind, hit.speed);
                A.hit = true;
                hits++;
                last.hit = true;
                last.impact = hit.point;
                last.speed = hit.speed;
                last.impulse = hit.impulse;
                last.damage = hit.damage;
            }
            A.phase += (strikeRate(A) * DT) / A.clip.durationMs;
            if (A.phase >= 1) {
                action = null;
            }
        }
        if (!RECOVERY.mode && !airborne && !action) {
            const hip = BODIES[0].translation();
            const chest = BODIES[1].translation();
            if (hip.y < 0.62 && chest.y - hip.y < 0.13) {
                cancelAction();
                RECOVERY.impact();
            }
        }
        return hit;
    }
    function queue(input) {
        if (input.clearAttack || RECOVERY.mode) buffer.clear();
        if (RECOVERY.mode) return;
        if (input.jump) jump = 0.12;
        buffer.put(input.attack ?? (input.target ? { kind: 'light', target: input.target } : null), inputClock);
    }
    function advanceInputTime(seconds) {
        inputClock += seconds;
        buffer.expire(inputClock);
    }
    function snapshot() {
        return {
            root: ROOT.toArray(),
            bag: target().body.translation(),
            parts: BODIES.map((b) => [b.translation(), b.rotation()]),
            phase: action?.phase ?? 0,
            hits,
            queued: Boolean(buffer.peek(inputClock)),
            combo,
            poise: poise.snapshot(),
            recovery: RECOVERY.mode,
            groundedFall: RECOVERY.down,

            sincePush: elapsed,
            last,
            airborne,
            airCount,
            clock,
        };
    }
    const contactTarget = { body: BODIES[1], pads: [BODIES[1].collider(0), BODIES[2].collider(0)] };
    return {
        queue,
        advanceInputTime,
        receiveImpact,
        capture() {
            return {
                scalars: {
                    airborne,
                    combo,
                    comboUntil,
                    previousKick,
                    wasRecovering,
                    action,
                    inputClock,
                    yaw,
                    gait,
                    clock,
                    hits,
                    seq,
                    jump,
                    last,
                    lateral,
                    rate,
                    landing,
                    airCount,
                    risk,
                    ready,
                    feedbackTicks,
                    elapsed,
                },
                root: ROOT.toArray(),
                vel: VELOCITY.toArray(),
                refs: REFERENCE.map((v) => v.toArray()),
                plants: PLANTS.map((v) => v?.toArray() ?? null),
                poise: poise.capture(),
                buffer: buffer.capture(),
                recovery: RECOVERY.capture(),
                motion: fullBody.capture(),
            };
        },
        load(d) {
            ({
                airborne,
                combo,
                comboUntil,
                previousKick,
                wasRecovering,
                action,
                inputClock,
                yaw,
                gait,
                clock,
                hits,
                seq,
                jump,
                last,
                lateral,
                rate,
                landing,
                airCount,
                risk,
                ready,
                feedbackTicks,
                elapsed,
            } = d.scalars);
            ROOT.fromArray(d.root);
            VELOCITY.fromArray(d.vel);
            d.refs.forEach((v, i) => REFERENCE[i].fromArray(v));
            d.plants.forEach((v, i) => (PLANTS[i] = v ? V().fromArray(v) : null));
            poise.load(d.poise);
            buffer.load(d.buffer);
            RECOVERY.load(d.recovery);
            fullBody.load(d.motion);
            if (action?.contact) action.contact.incoming = V().copy(action.contact.incoming);
        },
        rebind(next, nextFloor) {
            WORLD = next;
            FLOOR = nextFloor;
            for (let i = 0; i < BODIES.length; i++) BODIES[i] = WORLD.getRigidBody(BODIES[i].handle);
            RECOVERY.rebind(nextFloor);
            contactTarget.body = BODIES[1];
            contactTarget.pads = [BODIES[1].collider(0), BODIES[2].collider(0)];
        },
        injectImpact(push) {
            if (RECOVERY.mode || !Number.isFinite(push.x) || !Number.isFinite(push.z)) return;
            const direction = V(push.x, 0, push.z);
            const speed = direction.length();
            if (!speed) return;
            elapsed = 0;
            const body = BODIES[1];
            receiveImpact(
                {
                    body,
                    point: body.translation(),
                    direction: direction.normalize(),
                    impulse: 0,
                    speed,
                    kind: 'heavy',
                    damage: 0,
                },
                false,
                true,
            );
        },
        cancelAction,
        get recovering() {
            return Boolean(RECOVERY.mode);
        },
        prepare,
        finish,
        snapshot,
        target: () => contactTarget,
        root: ROOT,
        get phase() {
            return action?.phase ?? 0;
        },
        get hits() {
            return hits;
        },
    };
}

/** Practice keeps its original bag; both match athletes use the same physical contact rule. */
export function createDojang({ pace, mode = 'practice' } = {}) {
    const online = mode === 'online';
    const duel = online || mode === 'match';
    let { world, floor } = createWorld();
    let bag, pad, opponent, practiceTarget;
    const bagPoise = createPoise();
    if (!duel) {
        bag = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(...CENTER.toArray())
                .lockRotations()
                .setGravityScale(0)
                .setLinearDamping(3)
                .setCcdEnabled(true),
        );
        pad = world.createCollider(
            RAPIER.ColliderDesc.cylinder(0.8, 0.26).setMass(42).setRestitution(0.32).setCollisionGroups(0x40001),
            bag,
        );
        practiceTarget = { body: bag, pads: [pad] };
    }
    const fighter = createFighter({
        world,
        floor,
        pace,
        startX: -0.55,
        target: () => (duel ? opponent.target() : practiceTarget),
        // Every limb collides with the floor and the opposing articulated body.
        // Own limbs do not collide with one another.
        groups: () => 0x10006,
    });
    if (duel) {
        opponent = createFighter({
            world,
            floor,
            startX: 0.58,
            facing: Math.PI,
            target: () => fighter.target(),
            groups: () => 0x40003,
        });
    }
    let pendingPush = null,
        remaining = 0,
        elapsed = 0,
        nextAttack = MATCH.firstAttack,
        playerHealth = MATCH.health,
        opponentHealth = MATCH.health,
        phase = 'fighting',
        reason = null,
        ending = 0,
        winner = null;
    const neutral = { x: 0, z: 0 };

    function result() {
        winner = playerHealth === opponentHealth ? 'draw' : playerHealth > opponentHealth ? 'player' : 'opponent';
        phase = 'result';
    }
    let aiStrike = 0;
    function opponentInput() {
        const difference = V().copy(fighter.root).sub(opponent.root).setY(0);
        const distance = difference.length();
        const direction = difference.normalize();
        // The beginner opponent closes the gap before attacking; it cannot score from a distance.
        const speed = opponent.phase ? 0 : distance > 1.12 ? 0.55 : distance < 0.82 ? -0.5 : 0;
        const input = { x: direction.x * speed, z: direction.z * speed };
        if (
            elapsed >= nextAttack &&
            !opponent.phase &&
            !opponent.recovering &&
            !fighter.recovering &&
            distance <= 1.22
        ) {
            nextAttack = elapsed + MATCH.attackInterval;
            input.attack = {
                kind: ++aiStrike % 3 === 0 ? 'heavy' : 'light',
                target: V().copy(fighter.target().body.translation()).addScaledVector(direction, -0.14),
            };
        }
        return input;
    }
    function snapshot() {
        const frame = fighter.snapshot();
        if (!duel) return { ...frame, targetPoise: bagPoise.snapshot() };
        return {
            ...frame,
            opponent: opponent.snapshot(),
            targetPoise: opponent.snapshot().poise,
            match: {
                maxHealth: MATCH.health,
                duration: MATCH.duration,
                playerHealth,
                opponentHealth,
                phase,
                reason,
                remaining: Math.max(0, MATCH.duration - elapsed),
                winner,
            },
        };
    }
    function advance(input) {
        if (phase === 'result') return snapshot();
        const dt = Math.max(0, input.dt);
        const stepTime = Math.min(0.1, dt);
        // Real player input expires on the Worker consumption clock, before
        // catch-up physics. Deterministic direct runs and AI retain their dt.
        fighter.advanceInputTime(Math.max(0, input.inputElapsed ?? dt));
        opponent?.advanceInputTime(online ? Math.max(0, input.inputElapsed ?? dt) : dt);
        if (online && phase === 'fighting') opponent.queue(input.remote ?? neutral);
        if (phase === 'fighting') fighter.queue(input);
        if (bag && input.push) pendingPush = input.push;
        remaining += stepTime;
        while (remaining >= DT && phase !== 'result') {
            remaining -= DT;
            const a = fighter.prepare(phase === 'fighting' ? input : neutral);
            let b;
            if (duel) {
                const command = phase === 'fighting' ? (online ? (input.remote ?? neutral) : opponentInput()) : neutral;
                if (!online) opponent.queue(command);
                b = opponent.prepare(command);
            }
            if (bag)
                bag.applyImpulse(
                    CENTER.clone()
                        .sub(bag.translation())
                        .multiplyScalar(900 * DT)
                        .addScaledVector(bag.linvel(), -180 * DT),
                    true,
                );
            world.step();
            const playerHit = fighter.finish(a);
            if (pendingPush) {
                fighter.injectImpact(pendingPush);
                pendingPush = null;
            }
            if (bag) {
                bagPoise.tick(DT);
                if (playerHit) {
                    bagPoise.hit(playerHit.damage);
                }
            }
            if (duel) {
                const opponentHit = opponent.finish(b);
                if (phase === 'ending') {
                    ending += DT;
                    if (ending >= MATCH.koSeconds) result();
                    continue;
                }
                // Both contacts resolve from the same physics step before evaluating KO.
                if (playerHit && !opponent.recovering) opponentHealth = Math.max(0, opponentHealth - playerHit.damage);
                if (opponentHit && !fighter.recovering) playerHealth = Math.max(0, playerHealth - opponentHit.damage);
                if (playerHit) opponent.receiveImpact(playerHit, opponentHealth === 0);
                if (opponentHit) fighter.receiveImpact(opponentHit, playerHealth === 0);
                elapsed = Math.min(MATCH.duration, elapsed + DT);
                if (!playerHealth || !opponentHealth) {
                    phase = 'ending';
                    reason = 'ko';
                    fighter.cancelAction();
                    opponent.cancelAction();
                } else if (elapsed >= MATCH.duration - DT / 2) {
                    elapsed = MATCH.duration;
                    reason = 'time';
                    result();
                }
            }
        }
        return snapshot();
    }
    function checkpoint() {
        const meta = {
            remaining,
            elapsed,
            nextAttack,
            playerHealth,
            opponentHealth,
            phase,
            reason,
            ending,
            winner,
            aiStrike,
            pendingPush,
            blue: fighter.capture(),
            red: opponent.capture(),
        };
        const head = new TextEncoder().encode(
            JSON.stringify(meta, (_, v) => (v === Infinity ? '#inf' : v === -Infinity ? '#-inf' : v)),
        );
        const raw = world.takeSnapshot(),
            out = new Uint8Array(4 + head.length + raw.length);
        new DataView(out.buffer).setUint32(0, head.length, true);
        out.set(head, 4);
        out.set(raw, 4 + head.length);
        return out;
    }
    function restore(buf) {
        const size = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0, true);
        const d = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + size)), (_, v) =>
            v === '#inf' ? Infinity : v === '#-inf' ? -Infinity : v,
        );
        const old = world;
        world = RAPIER.World.restoreSnapshot(buf.subarray(4 + size));
        floor = world.getCollider(floor.handle);
        fighter.rebind(world, floor);
        opponent.rebind(world, floor);
        fighter.load(d.blue);
        opponent.load(d.red);
        ({
            remaining,
            elapsed,
            nextAttack,
            playerHealth,
            opponentHealth,
            phase,
            reason,
            ending,
            winner,
            aiStrike,
            pendingPush,
        } = d);
        old.free();
    }
    return { advance, snapshot, checkpoint, restore, free: () => world.free() };
}
