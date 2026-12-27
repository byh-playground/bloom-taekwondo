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
const GRAVITY = 15;
function height(y, vy, t) {
    return Math.max(0, y + vy * t - (GRAVITY * t * t) / 2);
}

// Each athlete owns the same trained movement, strike and recovery controller.
const MATCH = Object.freeze({ points: 3, duration: 30, firstAttack: 3, attackInterval: 3 });
function createWorld(duel = false) {
    const world = new RAPIER.World(V(0, -9.81));
    world.timestep = DT;
    const groups = duel ? 0x2001d : 0x20001;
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

function createFighter({ world: WORLD, floor: FLOOR, pace, startX, facing = 0, target, groups, spring }) {
    const fullBody = createMotionController(brain.model);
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
    const RECOVERY = createRecovery(ROOT, VELOCITY, BODIES, FLOOR, pace);
    let action = null,
        buffer = null,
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
    function begin(point) {
        yaw = Math.atan2(ROOT.z - point.z, point.x - ROOT.x);
        const LOAD = LIMIT(
            0.5 + Math.sin(gait) * Math.min(0.25, Math.hypot(VELOCITY.x, VELOCITY.z) * 0.1) + lateral,
            0.04,
            0.96,
        );
        const OPTIONS = [];
        for (const SIDE of [1, -1]) {
            for (const [I, C] of CLIPS.entries()) {
                const Q = aim(point, SIDE, I, (C.durationMs * C.contact) / 1300);
                const M = LMM.project([...Q, SIDE === 1 ? 1 - LOAD : LOAD, lateral * SIDE, rate * SIDE]);
                OPTIONS.push({ ...M, side: SIDE, clip: C, index: I });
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
        action = { duration: motion.durationMs, ...CHOICE, phase: 0, hit: false, point, id: ++seq, air: ROOT.y > 0.01 };
        last = { id: seq, label: CHOICE.clip.label, side: CHOICE.side, hit: false, air: action.air };
    }
    // Integrate N·s over eight fixed ticks, independent of display frame rate.
    const PUSH = V();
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
    let pulse = 0,
        elapsed = Infinity;
    function prepare(input) {
        clock += DT;
        const { body: BAG, pads } = target();
        const ASSIST = RECOVERY.update(BAG.translation(), buffer, input);
        const RUN = Math.min(1, Math.hypot(VELOCITY.x, VELOCITY.z) / 2.55);
        const SUPPORT = LIMIT(lateral * 10, -1, 1);
        const LAUNCH = jump > 0 && ROOT.y === 0 && !RECOVERY.mode;
        if (LAUNCH) {
            VELOCITY.y = LIMIT(DRIVE([0, 0, 1, RUN, SUPPORT])[1], 4, 5.3);
            landing = 0;
            jump = 0;
            airCount++;
        }
        jump = Math.max(0, jump - DT);
        const FX = feedbackTicks > 0 ? feedback('x') : [0, 0, 0];
        const FZ = feedbackTicks > 0 ? feedback('z') : [0, 0, 0];
        risk = LIMIT(Math.max(FX[2], FZ[2]), 0, 1);
        if (!RECOVERY.mode && buffer && (!action || ready > 0.5) && risk < 0.45 && !pulse) {
            action = null;
            begin(buffer);
            buffer = null;
        }
        const SPEED = action ? (ROOT.y > 0 ? 1.45 : 0.74) : 2.55;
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
        ROOT.x = LIMIT(ROOT.x + VELOCITY.x * DT, -3.35, 3.35);
        ROOT.z = LIMIT(ROOT.z + VELOCITY.z * DT, -2.35, 2.35);
        const BAG_POS = V().copy(BAG.translation());
        const GAP = ROOT.clone().sub(BAG_POS).setY(0);
        if (GAP.length() < 0.62) {
            ROOT.add(GAP.setLength(0.62 - GAP.length()));
        }
        landing = Math.max(0, landing - DT);
        if (ROOT.y > 0 || VELOCITY.y > 0) {
            ROOT.y = height(ROOT.y, VELOCITY.y, DT);
            VELOCITY.y -= GRAVITY * DT;
            if (ROOT.y === 0) {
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
            const T = Math.max(0, ((A.clip.contact - A.phase) * A.clip.durationMs) / 1300);
            const Q = aim(A.point, SIDE, A.index, T);
            A.state = LMM.advance(A.state, Q);
            channels = LMM.sample(A.state);
        } else {
            const DIRECTION = Math.atan2(ROOT.z - BAG_POS.z, BAG_POS.x - ROOT.x);
            yaw += Math.atan2(Math.sin(DIRECTION - yaw), Math.cos(DIRECTION - yaw)) * 0.125;
            channels[3] += 0.03 * Math.sin(clock * 3);
        }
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
                MOVE.x / 2.55,
                MOVE.z / 2.55,
                WALK / 2.55,
                ROOT.y,
                VELOCITY.y / 5,
            ]),
        );
        const DROP = LIMIT(STEPS[0][5], 0, 0.1) * (1 - BLEND);
        for (const I of [3, 4, 5, 8, 9]) {
            channels[I] = REST[I] + (channels[I] - REST[I]) * BLEND;
        }
        channels[3] += LEAN * 0.1 * (1 - BLEND);
        channels[4] += SIDE * STEPS[0][6] * (1 - BLEND);
        channels[3] += RECOVERY.lean;
        const PARTS = pose(channels, SIDE, 0.5, (ankle, sign, attack) => {
            const INDEX = sign === 1 ? 0 : 1;
            const [X, Z, LIFT, TUCK, CONTACT] = STEPS[INDEX];
            const STANCE = V(0.135 * sign + X, 0.065 + Math.max(0, LIFT) + DROP, 0.158 * sign + Z);
            // Predict retained world offset directly. The previous output is the next memory.
            const GOAL = STANCE.clone().applyQuaternion(ROT).add(ROOT);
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
            RECOVERY.foot(STANCE, sign, LOCAL);
            ankle.lerp(STANCE, 1 - BLEND);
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
            const f = fullBody.step((1300 * DT * action.duration) / action.clip.durationMs);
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
            P.center.applyQuaternion(ROT).add(ROOT);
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
        if (RECOVERY.mode === 'fall') {
            RECOVERY.coast();
        } else {
            driveRig(BODIES, PARTS, LIMIT(CONTROL([lateral, rate])[0], -10, 10), AXIS);
        }
        if (spring)
            BAG.applyImpulse(
                CENTER.clone()
                    .sub(BAG_POS)
                    .multiplyScalar(360 * DT)
                    .addScaledVector(BAG.linvel(), -26 * DT),
                true,
            );
        const FOOT = BODIES[SIDE === 1 ? 5 : 8];
        const INCOMING = V().copy(FOOT.linvel()).sub(BAG.linvel());
        const BEFORE = momentum();
        if (pulse > 0) {
            BODIES[1].applyImpulse(PUSH, true);
            pulse--;
        }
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
    function finish({ before, incoming, foot, targetPosition, parts, axis, pads }) {
        const CHANGE = momentum().sub(before);
        if (RECOVERY.observe(CHANGE)) {
            action = null;
            PLANTS.fill(null);
            VELOCITY.x = 0;
            VELOCITY.z = 0;
        }
        const IMPULSE = CHANGE.length();
        feedbackTicks = IMPULSE > 13 ? 24 : Math.max(0, feedbackTicks - 1);
        elapsed += DT;
        const DIFF = V().copy(BODIES[1].translation()).sub(parts[1].center).dot(axis);
        rate = (DIFF - lateral) * HZ;
        lateral = DIFF;
        if (action) {
            const A = action;
            const POINT = V().copy(foot.translation());
            const NORMAL = targetPosition.clone().sub(POINT).setY(0).normalize();
            const APPROACH = incoming.dot(NORMAL);
            if (
                !A.hit &&
                A.phase > 0.34 &&
                POINT.y > 0.54 &&
                A.phase < A.clip.contact + 0.1 &&
                APPROACH > 0.45 &&
                pads.some((pad) => pad.contactCollider(foot.collider(0), 0.005))
            ) {
                A.hit = true;
                hits++;
                last.hit = true;
                last.impact = POINT;
                last.speed = APPROACH;
            }
            A.phase += (1300 * DT) / A.clip.durationMs;
            if (A.phase >= 1) {
                action = null;
            }
        }
    }
    function queue(input) {
        if (input.push && Number.isFinite(input.push.x) && Number.isFinite(input.push.z)) {
            PUSH.set(input.push.x, 0, input.push.z)
                .clampLength(0, 840)
                .multiplyScalar(1 / 8);
            pulse = 8;
            elapsed = 0;
        }
        if (input.jump) {
            jump = 0.12;
        }
        if (input.target) {
            buffer = { ...input.target };
        }
    }
    function snapshot() {
        return {
            root: ROOT.toArray(),
            bag: target().body.translation(),
            parts: BODIES.map((b) => [b.translation(), b.rotation()]),
            phase: action?.phase ?? 0,
            hits,
            queued: !!buffer,
            recovery: RECOVERY.mode,
            groundedFall: RECOVERY.down,

            sincePush: elapsed,
            last,
            airCount,
            clock,
        };
    }
    const contactTarget = { body: BODIES[1], pads: [BODIES[1].collider(0), BODIES[2].collider(0)] };
    return {
        queue,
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
    const duel = mode === 'match';
    const { world, floor } = createWorld(duel);
    let bag, pad, opponent, practiceTarget;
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
            RAPIER.ColliderDesc.cylinder(0.8, 0.26).setMass(6).setRestitution(0.32).setCollisionGroups(0x40001),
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
        // Each body only collides with the floor and the other athlete's kicking feet.
        groups: duel ? (i) => (i === 5 || i === 8 ? 0x80006 : 0x10012) : undefined,
        spring: !duel,
    });
    if (duel) {
        opponent = createFighter({
            world,
            floor,
            startX: 0.58,
            facing: Math.PI,
            target: () => fighter.target(),
            groups: (i) => (i === 5 || i === 8 ? 0x100003 : 0x4000a),
        });
    }
    let remaining = 0,
        elapsed = 0,
        nextAttack = MATCH.firstAttack,
        winner = null;
    function opponentInput() {
        const difference = V().copy(fighter.root).sub(opponent.root).setY(0);
        const distance = difference.length();
        const direction = difference.normalize();
        // The beginner opponent closes the gap before attacking; it cannot score from a distance.
        const speed = opponent.phase ? 0 : distance > 1.12 ? 0.55 : distance < 0.82 ? -0.5 : 0;
        const input = { x: direction.x * speed, z: direction.z * speed };
        if (elapsed >= nextAttack && !opponent.phase && distance <= 1.22) {
            nextAttack = elapsed + MATCH.attackInterval;
            input.target = V().copy(fighter.target().body.translation()).addScaledVector(direction, -0.14);
        }
        return input;
    }
    function snapshot() {
        const frame = fighter.snapshot();
        if (!duel) return frame;
        return {
            ...frame,
            opponent: opponent.snapshot(),
            match: {
                points: MATCH.points,
                duration: MATCH.duration,
                playerScore: fighter.hits,
                opponentScore: opponent.hits,
                remaining: Math.max(0, MATCH.duration - elapsed),
                winner,
            },
        };
    }
    function advance(input) {
        if (winner) return snapshot();
        fighter.queue(duel ? { ...input, push: null } : input);
        remaining += Math.min(0.1, Math.max(0, input.dt));
        while (remaining >= DT && !winner) {
            remaining -= DT;
            const a = fighter.prepare(input);
            let b;
            if (duel) {
                const command = opponentInput();
                opponent.queue(command);
                b = opponent.prepare(command);
            }
            world.step();
            fighter.finish(a);
            if (duel) {
                opponent.finish(b);
                elapsed += DT;
                if (elapsed >= MATCH.duration - DT / 2) elapsed = MATCH.duration;
                if (
                    fighter.hits >= MATCH.points ||
                    opponent.hits >= MATCH.points ||
                    elapsed >= MATCH.duration - DT / 2
                ) {
                    winner =
                        fighter.hits === opponent.hits ? 'draw' : fighter.hits > opponent.hits ? 'player' : 'opponent';
                }
            }
        }
        return snapshot();
    }
    return { advance, free: () => world.free() };
}
