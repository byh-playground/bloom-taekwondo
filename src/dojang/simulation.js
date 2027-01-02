import { beginStride, carryStride, plantFoot } from './running-kick.js';
import { RingMatch } from './ring-match.js';
import { BoardArcade } from './board-arcade.js';
import { BoardRack } from './boards.js';
import { TurnPose } from './turn-pose.js';
import { flight, orbit, chamber, takeoff, shapeAnkle, shapePose, shapeChannels } from './advanced-motion.js';
import { RechargingPool } from '../../sdk/behavior.js';
import { Tactics } from './tactics.js';
import { Footwork } from './footwork.js';
import { TECHNIQUES, STAMINA, ATTACKS, MOVE_SPEED, COMBO_WINDOW, AttackBuffer, Poise, CombatRules } from './combat.js';
import { Recovery } from '../shared/physics/recovery.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, Quaternion } from 'three';
import { createLatentMatcher, createMotionNetwork, createMotionController } from '../../sdk/motion-matching.js';
import { CLIPS } from '../clips.js';
import { StrikeEngine } from '../taekwondo.js';
import { RigPose, PhysicalRig, NeckPoseProjection, HEIGHT, HZ } from '../rig.js';
import brain from '../controller.json' with { type: 'json' };
const { reaction: RESPONSE, footwork: FOOTWORK, strike: MODEL } = brain;

const UP = new Vector3(0, 1, 0),
    CENTER = new Vector3(0.58, 1.29, 0),
    DT = 1 / HZ;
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

// Each athlete owns the same trained movement, strike and recovery controller.
const MATCH = Object.freeze({ health: 200, duration: 60, koSeconds: RingMatch.finishSeconds });
// Rivals only choose movement and kicks. The same two athletes resolve every contact.
// Each beat names the kick and the time before the next attempt on the match clock.
const QUICK = {
    first: 3,
    approach: 0.55,
    range: 1.12,
    beats: [
        ['light', 1.25],
        ['light', 1.25],
        ['heavy', 1.25],
    ],
};
const TOUR_RIVALS = [
    { evade: 0.43, first: 3, approach: 0.44, range: 1.12, beats: [['light', 2.05]] },
    {
        press: 0.94,
        first: 1.9,
        approach: 0.78,
        range: 1.02,
        beats: [
            ['light', 0.54],
            ['light', 1.55],
        ],
    },
    { intercept: true, evade: 0.85, first: 2.3, approach: 0.8, range: 1.07, retreat: 1.55, beats: [['heavy', 1.95]] },
    {
        adapt: true,
        first: 1.6,
        approach: 0.75,
        range: 1.06,
        beats: [
            ['light', 0.62],
            ['heavy', 1.48],
            ['light', 1.08],
            ['light', 0.53],
            ['heavy', 1.32],
        ],
    },
];
// Motors follow the measured pelvis instead of anchoring to an invisible root.
// Bounded velocity corrections per tick. Distal joints trail the weight shift.
const ACTIVE_RIG = Object.freeze({
    core: PhysicalRig.motorProfile(24, 42, 0.23, 0.18, 0.85),
    neck: PhysicalRig.motorProfile(11, 20, 0.06, 0.055, 0.45),
    legs: PhysicalRig.motorProfile(31, 62, 0.33, 0.3, 2.8),
    arm: PhysicalRig.motorProfile(10, 19, 0.065, 0.05, 0.36),
    hand: PhysicalRig.motorProfile(7, 12, 0.035, 0.03, 0.25),
});
// A short prediction catches an accelerating lean before the torso folds.
// Blend only the pelvis/chest motors. Feet, head and arms retain their lag.
function walkingRig(bodies, speed) {
    if (speed < 0.1) return ACTIVE_RIG;
    const hip = bodies[0],
        chest = bodies[1];
    const p = hip.translation(),
        c = chest.translation();
    const v = hip.linvel(),
        w = chest.linvel();
    // Anticipate 60 ms of relative motion, not the speed across the floor.
    const horizon = 0.06;
    const lean = Math.hypot(c.x - p.x + (w.x - v.x) * horizon, c.z - p.z + (w.z - v.z) * horizon);
    // Keep normal sway up to 7 cm, then increase support over the next 6 cm.
    const weight = Math.min(1, speed / 1.7) * Math.min(1, Math.max(0, (lean - 0.07) / 0.06));
    if (!weight) return ACTIVE_RIG;
    const base = ACTIVE_RIG.core,
        brace = DASH_RIG.core;
    const mix = (key) => base[key] + (brace[key] - base[key]) * weight;
    return {
        ...ACTIVE_RIG,
        core: {
            positionGain: mix('positionGain'),
            rotationGain: mix('rotationGain'),
            damping: mix('damping'),
            angularBlend: mix('angularBlend'),
            limit: mix('limit'),
        },
    };
}
const STRIKE_RIG = Object.freeze({
    ...ACTIVE_RIG,
    legs: PhysicalRig.motorProfile(43, 96, 0.6, 0.65, 12),
    core: PhysicalRig.motorProfile(35, 76, 0.42, 0.4, 6),
});
const DASH_RIG = Object.freeze({
    ...ACTIVE_RIG,
    core: PhysicalRig.motorProfile(42, 98, 0.48, 0.55, 6),
    neck: PhysicalRig.motorProfile(30, 80, 0.38, 0.45, 3),
    arm: PhysicalRig.motorProfile(22, 55, 0.28, 0.29, 2),
});
const TURN_RIG = Object.freeze({
    ...STRIKE_RIG,
    neck: PhysicalRig.motorProfile(30, 95, 0.35, 0.52, 4),
    arm: PhysicalRig.motorProfile(30, 70, 0.3, 0.32, 4),
    hand: PhysicalRig.motorProfile(26, 58, 0.25, 0.28, 3),
});
// Inner faces of the court colliders. Slow only the inward walking
// component so the stride cannot keep pushing the hips through a wall.
const COURT = Object.freeze({ x: 4, z: 3 });
function brakeAtWall(velocity, position, edge) {
    const gap = edge - position * Math.sign(velocity);
    return velocity * Math.max(0, Math.min(1, (gap - 0.36) / 0.48));
}
const COMBAT = Object.freeze({
    lead: 0.025,
    impulseGain: 0.24,
    minImpulseSpeed: 1.5,
    maxImpulseSpeed: 2.8,
    traction: 18,
    dashTraction: 58,
    dashSpeed: 6.1,
    dashBrakeDistance: 0.62,
    dashClearance: 0.62,
    dashBrakeFraction: 1 / 2.9,
});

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
class Fighter {
    #neckPose = new NeckPoseProjection();
    static #limit(x, a, b) {
        return Math.max(a, Math.min(b, x));
    }
    #rig;
    static #height(y, vy, t) {
        return Math.max(0, y + vy * t - (GRAVITY * t * t) / 2);
    }
    #physicalContact(foot, pads, contact) {
        let hit = null;
        for (const pad of pads) {
            this.#WORLD.contactPair(foot, pad, (manifold, flipped) => {
                let impulse = 0;
                for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i);
                if (impulse <= (hit?.impulse ?? 0) || !manifold.numSolverContacts()) return;
                const point = new Vector3().copy(manifold.solverContactPoint(0));
                const direction = new Vector3().copy(manifold.normal()).multiplyScalar(flipped ? -1 : 1);
                direction.y = Fighter.#limit(
                    direction.y + (contact.incoming.y / Math.max(1, contact.speed)) * 0.2,
                    0.06,
                    0.45,
                );
                direction.normalize();
                hit = { head: pad === pads[1], body: pad.parent(), point, direction, impulse, speed: contact.speed };
            });
        }
        return hit;
    }
    #WORLD;
    #FLOOR;
    #pace;
    #target;
    #fullBody;
    #PLANTS;
    #ROOT;
    #VELOCITY;
    #BODIES;
    #RECOVERY;
    #MASS;
    #airborne;
    #poise;
    #combo;
    #chain = '';
    #stamina;
    #exhaustedUntil = 0;
    #comboUntil;
    #previousKick;
    #wasRecovering;
    #slipUntil = 0;
    #buffer;
    #recoil = null;
    #footwork = new Footwork();
    #action;
    #inputClock;
    #yaw;
    #gait;
    #clock;
    #hits;
    #seq;
    #jump;
    #last;
    #lateral;
    #rate;
    #landing;
    #airCount;
    #REFERENCE;
    #risk;
    #ready;
    #feedbackTicks;
    #elapsed;
    #contactTarget;
    constructor({ world: WORLD, floor: FLOOR, pace, startX, facing = 0, target, groups }) {
        this.#WORLD = WORLD;
        this.#FLOOR = FLOOR;
        this.#pace = pace;
        this.#target = target;
        this.#fullBody = new CheckpointMotion();
        this.#PLANTS = [null, null];
        this.#ROOT = new Vector3(startX);
        this.#VELOCITY = new Vector3();
        const START = RigPose.fromChannels(REST, 1);
        const startRotation = new Quaternion().setFromAxisAngle(UP, facing);
        for (const P of START) {
            P.center.applyQuaternion(startRotation).add(this.#ROOT);
            P.anchor.applyQuaternion(startRotation).add(this.#ROOT);
            P.rotation.premultiply(startRotation);
        }
        this.#rig = new PhysicalRig(this.#WORLD, START, true, groups);
        this.#BODIES = this.#rig.bodies;
        this.#RECOVERY = new Recovery(
            {
                anchor: (x, z) => this.#anchorRecovery(x, z),
                distance: (x, z) => Math.hypot(x - this.#ROOT.x, z - this.#ROOT.z),
            },
            this.#BODIES,
            this.#FLOOR,
            this.#pace,
            HZ,
        );
        this.#MASS = this.#BODIES.reduce((sum, body) => sum + body.mass(), 0);
        this.#airborne = false;
        this.#poise = new Poise();
        this.#chain = '';
        this.#combo = '';
        this.#stamina = new RechargingPool(STAMINA);
        this.#exhaustedUntil = 0;
        this.#comboUntil = 0;
        this.#previousKick = null;
        this.#wasRecovering = false;
        this.#buffer = new AttackBuffer();
        this.#action = null;
        this.#inputClock = 0;
        this.#yaw = facing;
        this.#gait = 0;
        this.#clock = 0;
        this.#hits = 0;
        this.#seq = 0;
        this.#jump = 0;
        this.#last = null;
        this.#lateral = 0;
        this.#rate = 0;
        this.#landing = 0;
        this.#airCount = 0;
        this.#REFERENCE = [new Vector3(), new Vector3()];
        this.#risk = 0;
        this.#ready = 1;
        this.#feedbackTicks = 0;
        this.#elapsed = Infinity;
        this.#contactTarget = {
            body: this.#BODIES[1],
            pads: [this.#BODIES[1].collider(0), this.#BODIES[2].collider(0)],
        };
    }
    #anchorRecovery(x, z) {
        this.#ROOT.set(x, 0, z);
        this.#VELOCITY.y = 0;
    }
    #trackRoot() {
        const hip = this.#BODIES[0].translation();
        this.#ROOT.x = hip.x;
        this.#ROOT.z = hip.z;
        if (this.#airborne) this.#ROOT.y = Math.max(0, hip.y - HEIGHT);
    }
    cancelAction() {
        this.#footwork.cancel();
        this.#action = null;
        this.#buffer.clear();
        this.#chain = '';
        this.#combo = '';
        this.#previousKick = null;
        this.#jump = 0;
        this.#PLANTS.fill(null);
        this.#VELOCITY.set(0, 0, 0);
        this.#airborne = false;
        this.#ROOT.y = 0;
    }
    receiveImpact(hit, knockout, force = false, transferSpeed) {
        // Both contacts have already been collected. Never erase a trade or stop a jump in flight.
        if (hit.interrupt && !this.#airborne) {
            this.#action = null;
            this.#previousKick = null;
            this.#combo = '';
        }
        this.#footwork.cancel();
        this.#buffer.clear();
        if (this.#RECOVERY.mode && !knockout) return;
        this.#chain = '';
        const broken = this.#poise.hit(hit.poiseDamage ?? hit.damage, knockout || force);
        const level = CombatRules.stagger(this.#poise.snapshot().value);
        this.#recoil = !broken && level ? { x: hit.direction.x, z: hit.direction.z, level, start: this.#clock } : null;
        const scale = broken ? 1 : ATTACKS[hit.kind].impulse * (hit.push ?? 1);
        // Rapier's collision already applied an impulse. Apply only the residual
        // arcade impulse at the contact point so the actual joints receive torque.
        const desired =
            this.#MASS *
            (transferSpeed ??
                Fighter.#limit(hit.speed * COMBAT.impulseGain, COMBAT.minImpulseSpeed, COMBAT.maxImpulseSpeed) * scale);
        const extra = Math.max(0, desired - hit.impulse);
        if (transferSpeed) this.#slipUntil = this.#clock + transferSpeed * 0.04;
        const local = Math.min(extra, hit.body.mass() * 9);
        hit.body.applyImpulseAtPoint(hit.direction.clone().multiplyScalar(local), hit.point, true);
        // Distribute the remainder across the articulated mass instead of giving
        // a light head or limb an explosively large instantaneous velocity.
        for (const B of this.#BODIES) {
            B.applyImpulse(hit.direction.clone().multiplyScalar(((extra - local) * B.mass()) / this.#MASS), true);
        }
        if (broken) {
            this.cancelAction();
            this.#RECOVERY.impact(knockout);
        }
    }
    #axis() {
        return new Vector3(Math.sin(this.#yaw), 0, Math.cos(this.#yaw));
    }
    #aim(point, side, c, t) {
        const RANGE = Math.hypot(point.x - this.#ROOT.x, point.z - this.#ROOT.z);
        const FORWARD = new Vector3(Math.cos(this.#yaw), 0, -Math.sin(this.#yaw));
        const D = new Vector3().copy(point).sub(this.#ROOT);
        const LEAD = this.#VELOCITY.clone().setY(0).multiplyScalar(Math.min(t, 0.14));
        const X = Math.max(0, D.dot(FORWARD) - LEAD.dot(FORWARD));
        const Z = D.sub(LEAD).dot(this.#axis()) * side;
        const Y = point.y - HEIGHT - Fighter.#height(this.#ROOT.y, this.#VELOCITY.y, t);
        return StrikeEngine.condition(
            c,
            Fighter.#limit(this.#action?.phase ?? 0, 0, 1),
            Fighter.#limit(Math.max(X, RANGE * 0.68), 0.22, 1.13),
            Fighter.#limit(Y, -0.3, 0.86),
            Fighter.#limit(Z, -0.53, 0.53),
        );
    }
    #begin({ target: point, kind }) {
        const profile = ATTACKS[kind];
        const linked = this.#chain.length > 0 && this.#clock <= this.#comboUntil && this.#previousKick;
        const letter = kind === 'heavy' ? '강' : '평';
        if (!linked) this.#chain = '';
        const finisher = CombatRules.finisher(this.#chain, letter);
        const timing = flight(finisher?.id, GRAVITY);
        if (!linked) this.#combo = '';
        this.#yaw = Math.atan2(this.#ROOT.z - point.z, point.x - this.#ROOT.x);
        const LOAD = Fighter.#limit(
            0.5 +
                Math.sin(this.#gait) * Math.min(0.25, Math.hypot(this.#VELOCITY.x, this.#VELOCITY.z) * 0.1) +
                this.#lateral,
            0.04,
            0.96,
        );
        const OPTIONS = [];
        for (const SIDE of [1, -1]) {
            for (const [I, C] of CLIPS.entries()) {
                const Q = this.#aim(point, SIDE, I, CombatRules.timeToContact(C, profile, 0, timing));
                const M = LMM.project([...Q, SIDE === 1 ? 1 - LOAD : LOAD, this.#lateral * SIDE, this.#rate * SIDE]);
                const variety = linked
                    ? (SIDE !== this.#previousKick.side ? 0.045 : 0) +
                      (I !== this.#previousKick.index ? 0.035 : 0) +
                      (profile.preferred.includes(C.id) ? 0.025 : 0)
                    : kind === 'heavy' && profile.preferred.includes(C.id)
                      ? 0.035
                      : 0;
                OPTIONS.push({ ...M, score: M.score + variety, side: SIDE, clip: C, index: I });
            }
        }
        OPTIONS.sort((a, b) => b.score - a.score);
        const CHOICE = finisher
            ? OPTIONS.find((o) => o.clip.id === finisher.clip && o.side === -this.#previousKick.side)
            : OPTIONS[0];
        // Continuous search selects the kick and leg. The shared body decoder supplies the canonical guard.
        const motion = this.#fullBody.start(brain.goals[CHOICE.index]);
        if (motion.id !== CHOICE.clip.id) throw Error('동작 모델과 기술 순서 불일치');
        const offset =
            brain.correction && this.#ROOT.y === 0 && Math.abs(this.#VELOCITY.z) < 0.45 && !this.#jump
                ? Fighter.#limit(
                      CORRECT([Math.hypot(this.#ROOT.x - point.x, this.#ROOT.z - point.z), point.y])[0],
                      -0.12,
                      0.12,
                  )
                : 0;
        point = { ...point, y: point.y + offset * brain.gain };
        const forward = new Vector3().copy(point).sub(this.#ROOT).setY(0).normalize();
        this.#action = {
            aimRange: Math.hypot(point.x - this.#ROOT.x, point.z - this.#ROOT.z),
            forwardX: forward.x,
            forwardZ: forward.z,
            kind,
            technique: finisher?.id ?? null,
            profile,
            duration: motion.durationMs,
            flight: timing,
            ...CHOICE,
            phase: 0,
            hit: false,
            point,
            id: ++this.#seq,
            air: this.#ROOT.y > 0.01,
        };
        if (!finisher && !this.#airborne && !this.#landing && !this.#recoil && !this.#footwork.bracing(this.#clock)) {
            const velocity = this.#momentum().setY(0).divideScalar(this.#MASS).clampLength(0, MOVE_SPEED);
            beginStride(this.#action, forward, velocity, this.#VELOCITY);
        }
        // Only an attack that passed the stamina and readiness checks counts.
        this.#chain = CombatRules.advanceCommand(this.#chain, letter);
        this.#combo = (this.#combo + letter).slice(-10);
        this.#comboUntil = this.#clock + (timing?.duration ?? CHOICE.clip.durationMs / profile.rate) + COMBO_WINDOW;
        this.#previousKick = this.#chain ? CHOICE : null;
        this.#last = {
            kind,
            id: this.#seq,
            label: finisher?.label ?? CHOICE.clip.label,
            technique: finisher?.id ?? null,
            side: CHOICE.side,
            hit: false,
            air: this.#action.air,
        };
    }
    #momentum() {
        const M = new Vector3();
        for (const B of this.#BODIES) {
            M.addScaledVector(B.linvel(), B.mass());
        }
        return M.setY(0);
    }
    #feedback(axis) {
        const P = this.#BODIES[0],
            C = this.#BODIES[1];
        const X = Fighter.#limit(P.translation()[axis] - this.#REFERENCE[0][axis], -0.26, 0.26);
        const Y = Fighter.#limit(C.translation()[axis] - this.#REFERENCE[1][axis], -0.31, 0.31);
        const D = Fighter.#limit(C.linvel()[axis] - this.#VELOCITY[axis], -7, 7);
        return REACTION([X, Y, D, Number(this.#ROOT.y > 0)]);
    }
    prepare(input, platform) {
        this.#clock += DT;
        this.#stamina.tick(DT);
        this.#elapsed += DT;
        if (this.#wasRecovering && !this.#RECOVERY.mode) this.#poise.restored();
        this.#wasRecovering = Boolean(this.#RECOVERY.mode);
        this.#poise.tick(DT, this.#wasRecovering);
        if (!this.#action && this.#clock > this.#comboUntil) {
            this.#chain = '';
            this.#combo = '';
            this.#previousKick = null;
        }
        this.#trackRoot();
        // Unsupported bodies retain their momentum and joint constraints, without
        // stance motors, ground braking or the get-up controller pulling them back.
        if (platform?.falling(this.#ROOT)) {
            if (this.#action || this.#jump) this.cancelAction();
            return { passive: true };
        }
        const target = this.#target();
        const { body: BAG, pads } = target;
        const ASSIST = this.#RECOVERY.update();
        if (this.#RECOVERY.passive()) {
            this.#RECOVERY.coast();
            return { passive: true };
        }
        const RUN = Math.min(1, Math.hypot(this.#VELOCITY.x, this.#VELOCITY.z) / MOVE_SPEED);
        const SUPPORT = Fighter.#limit(this.#lateral * 10, -1, 1);
        const hop = takeoff(this.#action);
        const LAUNCH =
            (this.#jump > 0 ||
                (hop > 0 && [5, 8].some((i) => this.#FLOOR.contactCollider(this.#BODIES[i].collider(0), 0.035)))) &&
            this.#ROOT.y === 0 &&
            !this.#RECOVERY.mode &&
            !this.#airborne;
        if (LAUNCH) {
            this.#VELOCITY.y = this.#jump > 0 ? Fighter.#limit(DRIVE([0, 0, 1, RUN, SUPPORT])[1], 4, 5.3) : hop;
            if (this.#action) this.#action.air = true;
            this.#airborne = true;
            // Set the launch speed of the whole body even when the wind-up is descending.
            const delta =
                this.#VELOCITY.y -
                (this.#jump > 0 ? 0 : this.#BODIES.reduce((sum, b) => sum + b.mass() * b.linvel().y, 0) / this.#MASS);
            const push = new Vector3(0, delta, 0);
            // Set forward momentum at takeoff. There is no midair target tracking.
            if (hop && this.#jump <= 0 && ['hook', 'tornado'].includes(this.#action.technique)) {
                const forward = new Vector3(Math.cos(this.#yaw), 0, -Math.sin(this.#yaw));
                push.addScaledVector(
                    forward,
                    (this.#action.technique === 'hook' ? 0.34 : 0.02) - this.#momentum().dot(forward) / this.#MASS,
                );
            }
            for (const B of this.#BODIES) B.applyImpulse(push.clone().multiplyScalar(B.mass()), true);
            this.#landing = 0;
            this.#jump = 0;
            this.#airCount++;
        }
        this.#jump = Math.max(0, this.#jump - DT);
        const FX = this.#feedbackTicks > 0 ? this.#feedback('x') : [0, 0, 0];
        const FZ = this.#feedbackTicks > 0 ? this.#feedback('z') : [0, 0, 0];
        this.#risk = Fighter.#limit(Math.max(FX[2], FZ[2]), 0, 1);
        if (
            !this.#RECOVERY.mode &&
            target.ready !== false &&
            this.#buffer.peek(this.#inputClock) &&
            (!this.#action ||
                (this.#action.phase > CombatRules.recoveryStart(this.#action) &&
                    this.#clock >= (this.#action.followAt ?? Infinity) &&
                    this.#ready > 0.5)) &&
            this.#risk < 0.45
        ) {
            const command = this.#buffer.take(this.#inputClock);
            const cost = CombatRules.cost(command.kind, command.target.y);
            if (this.#stamina.spend(cost)) {
                this.#exhaustedUntil = 0;
                this.#action = null;
                this.#begin(command);
            } else this.#exhaustedUntil = this.#clock + 0.5;
        }
        const SPEED = this.#action ? (this.#ROOT.y > 0 ? 1.65 : 0.95) : MOVE_SPEED;
        const WANT = ASSIST ?? new Vector3(input.x, 0, input.z).clampLength(0, 1).multiplyScalar(SPEED);
        if (this.#action?.run) {
            if (this.#airborne || this.#recoil) this.#action.run = null;
            else carryStride(this.#action, WANT);
        }
        if (!platform && !ASSIST && !this.#airborne && (!this.#action || this.#action.run) && !this.#RECOVERY.mode) {
            WANT.x = brakeAtWall(WANT.x, this.#ROOT.x, COURT.x);
            WANT.z = brakeAtWall(WANT.z, this.#ROOT.z, COURT.z);
        }
        const burst = this.#footwork.update(
            this.#clock,
            input,
            new Vector3(Math.cos(this.#yaw), 0, -Math.sin(this.#yaw)),
            !this.#action && !this.#airborne && !this.#RECOVERY.mode && !input.clearAttack && !this.#landing,
            this.#stamina,
        );
        const BAG_POS = new Vector3().copy(BAG.translation());
        let dashSpeed = 0;
        if (burst) {
            const progress = (this.#clock - burst.start) / burst.duration;
            dashSpeed = COMBAT.dashSpeed * Math.min(1, (1 - progress) / COMBAT.dashBrakeFraction);
            // Brake only motion towards the opponent. A sidestep must still clear a close guard.
            const dx = BAG_POS.x - this.#ROOT.x,
                dz = BAG_POS.z - this.#ROOT.z;
            const gap = Math.hypot(dx, dz);
            const closing = gap > 0 ? (dx * burst.x + dz * burst.z) / gap : 0;
            if (closing > 0) {
                const clearance = Fighter.#limit((gap - COMBAT.dashClearance) / COMBAT.dashBrakeDistance, 0, 1);
                dashSpeed = Math.min(dashSpeed, COMBAT.dashSpeed * (1 - closing * closing * (1 - clearance)));
            }
            // Keep the learned stride inside its walking range. Only the planted feet
            // drive the faster burst, so the body can brake without pitching over.
            WANT.set(burst.x, 0, burst.z).multiplyScalar(Math.min(MOVE_SPEED, dashSpeed));
        }
        const accelerate = (error) => {
            if (Math.abs(error) < 0.01) {
                return error;
            }
            const DV = DRIVE([error, Number(this.#ROOT.y > 0), 0, RUN, SUPPORT])[0];
            return Fighter.#limit(DV, Math.min(0, error), Math.max(0, error));
        };
        this.#VELOCITY.x += accelerate(WANT.x - this.#VELOCITY.x);
        this.#VELOCITY.z += accelerate(WANT.z - this.#VELOCITY.z);
        this.#landing = Math.max(0, this.#landing - DT);
        if (this.#airborne && !LAUNCH) {
            this.#VELOCITY.y = this.#BODIES[0].linvel().y;
            if (
                this.#VELOCITY.y < 0 &&
                [5, 8].some((i) => this.#FLOOR.contactCollider(this.#BODIES[i].collider(0), 0.005))
            ) {
                this.#airborne = false;
                this.#ROOT.y = 0;
                this.#VELOCITY.y = 0;
                this.#landing = 0.16;
            }
        }
        const recoil = this.#recoil;
        if (recoil?.level >= 2 && !this.#airborne && !this.#RECOVERY.mode) {
            const brace = Math.max(0, 1 - (this.#clock - recoil.start) / 0.21) * (recoil.level - 1);
            this.#VELOCITY.x += recoil.x * brace * DT * 9;
            this.#VELOCITY.z += recoil.z * brace * DT * 9;
        }
        const WALK = Math.hypot(this.#VELOCITY.x, this.#VELOCITY.z);
        this.#gait += WALK * DT * 6.7;
        const SIDE = this.#action?.side ?? 1;
        let channels = REST.slice();
        if (this.#action) {
            const A = this.#action;
            A.air ||= this.#ROOT.y > 0.01;
            this.#last.air = A.air;
            const T = CombatRules.timeToContact(A.clip, A.profile, A.phase, A.flight);
            const Q = this.#aim(A.point, SIDE, A.index, T);
            A.state = LMM.advance(A.state, Q);
            channels = LMM.sample(A.state);
        } else {
            const DIRECTION = Math.atan2(this.#ROOT.z - BAG_POS.z, BAG_POS.x - this.#ROOT.x);
            this.#yaw += Math.atan2(Math.sin(DIRECTION - this.#yaw), Math.cos(DIRECTION - this.#yaw)) * 0.125;
        }
        const ORIGIN = this.#ROOT.clone();
        if (!this.#RECOVERY.mode) ORIGIN.addScaledVector(this.#VELOCITY.clone().setY(0), COMBAT.lead);
        const ROT = new Quaternion().setFromAxisAngle(UP, this.#yaw);
        const MOVE = this.#VELOCITY.clone().setY(0).applyQuaternion(ROT.clone().invert());
        const [WEIGHT, RELEASE] = this.#action
            ? TRANSITION([this.#action.phase, RUN, Number(this.#ROOT.y > 0), this.#risk])
            : [0, 1];
        const BLEND = Fighter.#limit(WEIGHT, 0, 1);
        this.#ready = RELEASE;
        // Body feedback in the character frame, measured before setting this tick's targets.
        const LOCAL = ROT.clone().invert();
        const OFFSET = new Vector3()
            .copy(this.#BODIES[1].translation())
            .sub(this.#BODIES[0].translation())
            .applyQuaternion(LOCAL);
        const ERROR = new Vector3().copy(this.#BODIES[0].translation()).sub(this.#ROOT).applyQuaternion(LOCAL);
        const DRIFT = new Vector3().copy(this.#BODIES[0].linvel()).sub(this.#VELOCITY).applyQuaternion(LOCAL);
        const [DX, DY, DZ, LEAN] =
            this.#landing > 0
                ? BALANCE([
                      this.#landing / 0.16,
                      Fighter.#limit(ERROR.z, -0.18, 0.18),
                      Fighter.#limit(ERROR.x, -0.18, 0.18),
                      Fighter.#limit(ERROR.y - HEIGHT + 0.016, -0.15, 0.15),
                      Fighter.#limit(DRIFT.z, -3, 3),
                      Fighter.#limit(DRIFT.x, -3, 3),
                      Fighter.#limit(DRIFT.y, -5, 5),
                      Fighter.#limit(OFFSET.x, -0.1, 0.1),
                  ])
                : [0, 0, 0, 0];
        const CORRECTION = new Vector3(DX, DY, DZ).multiplyScalar(0.1 * (1 - BLEND)).applyQuaternion(ROT);
        const STEPS = [1, -1].map((sign) =>
            STRIDE([
                sign * Math.sin(this.#gait),
                sign * Math.cos(this.#gait),
                MOVE.x / MOVE_SPEED,
                MOVE.z / MOVE_SPEED,
                WALK / MOVE_SPEED,
                this.#ROOT.y,
                this.#VELOCITY.y / 5,
            ]),
        );
        const DROP = Fighter.#limit(STEPS[0][5], 0, 0.1) * (1 - BLEND);
        for (const I of [3, 4, 5, 8, 9]) {
            channels[I] = REST[I] + (channels[I] - REST[I]) * BLEND;
        }
        if (!this.#action && !this.#RECOVERY.mode) {
            const weight = Math.sin(this.#clock * 4.4) * (1 - RUN) + Math.sin(this.#gait) * RUN;
            channels[3] += 0.065 * weight;
            channels[4] += 0.11 * weight;
            channels[9] += 0.09 * weight;
        }
        if (burst) channels[3] += ((burst.back ? -0.12 : -0.24) * burst.facing * dashSpeed) / COMBAT.dashSpeed;
        channels[3] += LEAN * 0.1 * (1 - BLEND);
        channels[4] += SIDE * STEPS[0][6] * (1 - BLEND);
        channels[3] += this.#RECOVERY.lean;
        const style = this.#action?.technique ? shapeChannels(this.#action, channels, this.#ROOT) : null;
        const fit = chamber(this.#action, channels, brain.chamber);
        const PARTS = RigPose.fromChannels(channels, SIDE, 0.5, (ankle, sign, attack) => {
            const INDEX = sign === 1 ? 0 : 1;
            const [X, Z, LIFT, TUCK, CONTACT] = STEPS[INDEX];
            const STANCE = new Vector3(0.135 * sign + X, 0.065 + Math.max(0, LIFT) + DROP, 0.158 * sign + Z);
            // Predict retained world offset directly. The previous output is the next memory.
            const GOAL = STANCE.clone().applyQuaternion(ROT).add(ORIGIN);
            const DELTA = (this.#PLANTS[INDEX] ?? GOAL).clone().sub(GOAL);
            const retain = (d) => {
                const Q = [CONTACT, RUN, this.#ROOT.y, BLEND, Fighter.#limit(d, -0.24, 0.24)];
                const POS = PLANT(Q)[0];
                Q[4] *= -1;
                return (POS - PLANT(Q)[0]) / 16;
            };
            const HOLD = new Vector3(retain(DELTA.x), 0, retain(DELTA.z));
            this.#PLANTS[INDEX] = GOAL.add(HOLD);
            STANCE.add(HOLD.applyQuaternion(LOCAL));
            if (!attack && this.#ROOT.y > 0) {
                ankle.y += Math.max(0, TUCK);
            }
            STANCE.y += this.#RECOVERY.mode === 'rise' ? this.#RECOVERY.lowering : 0;
            STANCE.x += this.#RECOVERY.footOffset;
            ankle.lerp(STANCE, 1 - BLEND);
            if (!attack && this.#action?.run) plantFoot(this.#action, ankle);
            // Chamber the leg before extending, leaving room for the knee at close range.
            if (attack && this.#action && !this.#action.air) {
                const range = Math.hypot(this.#action.point.x - this.#ROOT.x, this.#action.point.z - this.#ROOT.z);
                const p = this.#action.phase / this.#action.clip.contact;
                if (range < 0.8 && p < 1.12) {
                    const weight =
                        Fighter.#limit((0.8 - range) / 0.1, 0, 1) *
                        Fighter.#limit((p - 0.16) / 0.3, 0, 1) *
                        Fighter.#limit((1.12 - p) / 0.12, 0, 1);
                    const reach = Fighter.#limit((p - 0.68) / 0.23, 0, 1);
                    ankle.x += (range - 0.43 + reach * 0.64 - ankle.x) * weight;
                    ankle.y += (this.#action.point.y - ankle.y) * weight;
                }
            }
            if (this.#action?.technique) shapeAnkle(this.#action, ankle, attack, style);
            if (attack && fit) {
                ankle.x += fit.tuck * fit.weight;
                ankle.y += (this.#action.point.y - this.#ROOT.y - 0.12 - ankle.y) * fit.lift * fit.weight;
                ankle.z += SIDE * fit.sweep * fit.weight;
                if (fit.attackArc) orbit(this.#action, ankle, this.#ROOT, fit);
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
        if (this.#action) {
            const f = this.#fullBody.step(
                (CombatRules.strikeRate(this.#action) * DT * this.#action.duration) / this.#action.clip.durationMs,
            );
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
        // A turn and its fitted reach form one target. The base pace/aim
        // calibration runs before any chamber candidates have been fitted.
        const turn = fit && TurnPose.sample(this.#action);
        if (turn) TurnPose.apply(this.#action, PARTS, turn, this.#ROOT);
        else if (this.#action?.technique) shapePose(this.#action, PARTS, style);
        const AXIS = this.#axis();
        for (const P of PARTS) {
            P.center.applyQuaternion(ROT).add(ORIGIN);
            P.center.y -= 0.016 + DROP + this.#RECOVERY.lowering;
            P.center.add(CORRECTION);
            P.rotation.premultiply(ROT);
        }
        this.#REFERENCE[0].copy(PARTS[0].center);
        this.#REFERENCE[1].copy(PARTS[1].center);
        if (this.#feedbackTicks > 0) {
            const SHIFT = new Vector3(FX[0], 0, FZ[0]).multiplyScalar(0.125);
            const BRACE = new Vector3(FX[1], 0, FZ[1]).multiplyScalar(0.125);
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
        // Brace the shoulders first. A deeper stagger also drives the supporting gait back.
        if (this.#recoil && !this.#RECOVERY.mode && !this.#airborne) {
            const { x, z, level, start } = this.#recoil;
            const progress = (this.#clock - start) / (0.16 + level * 0.06);
            if (progress >= 1) this.#recoil = null;
            else {
                const sway = Math.sin(progress * Math.PI) * level;
                for (const index of [1, 2, 9, 10, 11, 12, 13, 14]) {
                    const offset = sway * (index === 2 ? 0.035 : 0.022);
                    PARTS[index].center.x += x * offset;
                    PARTS[index].center.z += z * offset;
                }
            }
        }
        this.#RECOVERY.adjust(PARTS);
        const beforeDrive = this.#momentum();
        const motor = this.#rig.drive(
            PARTS,
            Fighter.#limit(CONTROL([this.#lateral, this.#rate])[0], -10, 10),
            AXIS,
            turn
                ? TURN_RIG
                : this.#action || this.#landing > 0
                  ? STRIKE_RIG
                  : this.#footwork.bracing(this.#clock)
                    ? DASH_RIG
                    : this.#airborne || this.#RECOVERY.mode || this.#recoil || this.#feedbackTicks
                      ? ACTIVE_RIG
                      : walkingRig(this.#BODIES, WALK),
        );
        // Pose motors articulate limbs without creating a net horizontal
        // force. Grounded gait supplies a bounded traction impulse.
        const traction = new Vector3();
        const supported = [5, 8].some((i) => this.#FLOOR.contactCollider(this.#BODIES[i].collider(0), 0.035));
        if (supported && !this.#airborne && this.#clock >= this.#slipUntil) {
            const step = turn?.id === 'round' ? 0.5 * turn.weight : 0;
            if (burst) traction.set(burst.x * dashSpeed, 0, burst.z * dashSpeed);
            else traction.copy(this.#VELOCITY);
            const action = this.#action;
            const technique = TECHNIQUES[action?.technique];
            const advance = technique?.advance;
            if (
                advance &&
                (!technique.clearance ||
                    Math.hypot(BAG_POS.x - this.#ROOT.x, BAG_POS.z - this.#ROOT.z) > technique.clearance) &&
                (!action.flight || (action.aimRange > 1.18 && action.aimRange < 1.4)) &&
                action.phase < action.clip.contact
            ) {
                // Fixed aim from the command, never steer toward the opponent mid-kick.
                traction.addScaledVector(new Vector3(action.forwardX, 0, action.forwardZ), advance);
            }
            if (step) traction.addScaledVector(new Vector3(Math.cos(this.#yaw), 0, -Math.sin(this.#yaw)), step);
            traction
                .setY(0)
                .sub(beforeDrive.divideScalar(this.#MASS))
                .clampLength(0, (burst ? COMBAT.dashTraction : COMBAT.traction) * DT)
                .multiplyScalar(this.#MASS);
        }
        // While standing or airborne, gravity and floor contacts supply
        // the vertical support. Allow vertical assistance during supported landing and get-up.
        const correction = traction.sub(
            this.#RECOVERY.mode === 'rise' || (this.#landing > 0 && supported) ? motor.setY(0) : motor,
        );
        for (const B of this.#BODIES) B.applyImpulse(correction.clone().multiplyScalar(B.mass() / this.#MASS), true);
        const FOOT = this.#BODIES[SIDE === 1 ? 5 : 8];
        const INCOMING = new Vector3().copy(FOOT.linvel()).sub(BAG.linvel());
        const BEFORE = this.#momentum();
        return {
            before: BEFORE,
            incoming: INCOMING,
            foot: FOOT,
            targetPosition: BAG_POS,
            parts: PARTS,
            axis: AXIS,
            pads,
            target,
        };
    }
    finish({ before, incoming, foot, targetPosition, parts, axis, pads, target, passive }) {
        this.#trackRoot();
        if (passive) return null;
        const CHANGE = this.#momentum().sub(before);
        const IMPULSE = CHANGE.length();
        this.#feedbackTicks = IMPULSE > 13 ? 24 : Math.max(0, this.#feedbackTicks - 1);
        const DIFF = new Vector3().copy(this.#BODIES[1].translation()).sub(parts[1].center).dot(axis);
        this.#rate = (DIFF - this.#lateral) * HZ;
        this.#lateral = DIFF;
        let hit = null;
        if (this.#action) {
            const A = this.#action;
            const POINT = new Vector3().copy(foot.translation());
            const NORMAL = targetPosition.clone().sub(POINT).setY(0).normalize();
            const APPROACH = incoming.dot(NORMAL);
            const eligible =
                !A.hit && A.phase > 0.34 && POINT.y > 0.54 && A.phase < A.clip.contact + 0.1 && APPROACH > 0.45;
            const collider = foot.collider(0);
            if (target.strike) {
                hit = target.strike(A, foot, incoming, this.#ROOT, this.#clock);
            } else if (!A.hit) {
                if (
                    eligible &&
                    pads.some((pad) => pad.contactCollider(collider, 0.005)) &&
                    (!A.contact || this.#clock > A.contact.until || APPROACH > A.contact.speed)
                ) {
                    A.contact = { speed: APPROACH, incoming: incoming.clone(), until: this.#clock + 2 * DT };
                }
                if (A.contact && this.#clock <= A.contact.until) {
                    hit = this.#physicalContact(collider, pads, A.contact);
                }
            }
            if (hit) {
                hit.kind = A.kind;
                const spec = TECHNIQUES[A.technique];
                const base = CombatRules.damageFor(A.kind, hit.speed);
                const distance = Math.hypot(hit.point.x - this.#ROOT.x, hit.point.z - this.#ROOT.z);
                const quality = CombatRules.contactQuality(spec, distance);
                hit.push = (spec?.push ?? 1) * quality.push;
                hit.poiseDamage = Math.round(base * (spec?.balance ?? 1) * quality.balance);
                hit.damage = CombatRules.healthDamage(base, hit.head);
                this.#last.head = hit.head;
                A.hit = true;
                this.#hits++;
                this.#last.hit = true;
                this.#last.impact = hit.point;
                // Preserve the incident direction for presentation after the solver separates the fighters.
                this.#last.incoming = (hit.incoming ?? A.contact.incoming).clone().normalize();
                this.#last.speed = hit.speed;
                this.#last.impulse = hit.impulse;
                this.#last.damage = hit.damage;
            }
            // Keep the first kick's early mash filter. As the leg extends,
            // promote a still-live command even when there is no opponent.
            if ((this.#chain || target.ready === false) && A.phase >= A.clip.contact - 0.1)
                this.#buffer.holdForChain(this.#inputClock);
            A.phase += (CombatRules.strikeRate(A) * DT) / A.clip.durationMs;
            if (A.contact && this.#clock > A.contact.until) A.contact = null;
            if (A.phase > CombatRules.recoveryStart(A) && A.followAt === undefined) {
                A.followAt = this.#clock + CombatRules.missDelay(A);
                if (!A.hit) target.miss?.();
            }
            if (A.phase >= 1) {
                this.#action = null;
            }
        }
        if (!this.#RECOVERY.mode && !this.#airborne && !this.#action) {
            const hip = this.#BODIES[0].translation();
            const chest = this.#BODIES[1].translation();
            if (hip.y < 0.62 && chest.y - hip.y < 0.13) {
                this.cancelAction();
                this.#RECOVERY.impact();
            }
        }
        return hit;
    }
    queue(input) {
        if (input.clearAttack) this.#footwork.cancel();
        if (input.clearAttack || this.#RECOVERY.mode) this.#buffer.clear();
        if (this.#RECOVERY.mode) return;
        if (input.jump) this.#jump = 0.12;
        this.#buffer.put(
            input.attack ?? (input.target ? { kind: 'light', target: input.target } : null),
            this.#inputClock,
        );
        if (this.#action && this.#chain.length > 1) this.#buffer.holdForChain(this.#inputClock);
    }
    advanceInputTime(seconds) {
        this.#inputClock += seconds;
        this.#buffer.expire(this.#inputClock);
    }
    snapshot() {
        const pending = this.#buffer.peek(this.#inputClock);
        return {
            root: this.#ROOT.toArray(),
            bag: this.#target().body.translation(),
            parts: this.#neckPose.project(this.#BODIES.map((b) => [b.translation(), b.rotation()])),
            phase: this.#action?.phase ?? 0,
            hits: this.#hits,
            queued: Boolean(pending),
            queuedKind: pending?.kind,
            chain: this.#chain,
            stamina: Math.floor(this.#stamina.value + STAMINA.tolerance),
            exhausted: this.#clock < this.#exhaustedUntil,
            combo: this.#combo,
            poise: this.#poise.snapshot(),
            recovery: this.#RECOVERY.mode,
            groundedFall: this.#RECOVERY.down,

            sincePush: this.#elapsed,
            last: this.#last,
            airborne: this.#airborne,
            stepId: this.#footwork.stepId,
            airCount: this.#airCount,
            clock: this.#clock,
        };
    }
    capture() {
        return {
            scalars: {
                airborne: this.#airborne,
                combo: this.#combo,
                comboUntil: this.#comboUntil,
                chain: this.#chain,
                stamina: this.#stamina.value,
                rest: this.#stamina.elapsedSeconds,
                exhaustedUntil: this.#exhaustedUntil,
                previousKick: this.#previousKick,
                wasRecovering: this.#wasRecovering,
                slipUntil: this.#slipUntil,
                action: this.#action,
                inputClock: this.#inputClock,
                yaw: this.#yaw,
                gait: this.#gait,
                clock: this.#clock,
                hits: this.#hits,
                seq: this.#seq,
                jump: this.#jump,
                last: this.#last,
                lateral: this.#lateral,
                rate: this.#rate,
                landing: this.#landing,
                airCount: this.#airCount,
                risk: this.#risk,
                ready: this.#ready,
                recoil: this.#recoil,
                feedbackTicks: this.#feedbackTicks,
                elapsed: this.#elapsed,
            },
            root: this.#ROOT.toArray(),
            vel: this.#VELOCITY.toArray(),
            refs: this.#REFERENCE.map((v) => v.toArray()),
            plants: this.#PLANTS.map((v) => v?.toArray() ?? null),
            footwork: this.#footwork.capture(),
            poise: this.#poise.capture(),
            buffer: this.#buffer.capture(),
            recovery: this.#RECOVERY.capture(),
            motion: this.#fullBody.capture(),
        };
    }
    load(d) {
        ({
            airborne: this.#airborne,
            combo: this.#combo,
            comboUntil: this.#comboUntil,
            chain: this.#chain,
            exhaustedUntil: this.#exhaustedUntil,
            previousKick: this.#previousKick,
            wasRecovering: this.#wasRecovering,
            slipUntil: this.#slipUntil,
            action: this.#action,
            inputClock: this.#inputClock,
            yaw: this.#yaw,
            gait: this.#gait,
            clock: this.#clock,
            hits: this.#hits,
            seq: this.#seq,
            jump: this.#jump,
            last: this.#last,
            lateral: this.#lateral,
            rate: this.#rate,
            landing: this.#landing,
            airCount: this.#airCount,
            risk: this.#risk,
            ready: this.#ready,
            recoil: this.#recoil,
            feedbackTicks: this.#feedbackTicks,
            elapsed: this.#elapsed,
        } = d.scalars);
        this.#ROOT.fromArray(d.root);
        this.#VELOCITY.fromArray(d.vel);
        d.refs.forEach((v, i) => this.#REFERENCE[i].fromArray(v));
        d.plants.forEach((v, i) => (this.#PLANTS[i] = v ? new Vector3().fromArray(v) : null));
        this.#footwork.load(d.footwork);
        this.#poise.load(d.poise);
        this.#buffer.load(d.buffer);
        this.#stamina.load(d.scalars.stamina, d.scalars.rest);
        this.#RECOVERY.load(d.recovery);
        this.#fullBody.load(d.motion);
        if (this.#action?.contact) this.#action.contact.incoming = new Vector3().copy(this.#action.contact.incoming);
    }
    rebind(next, nextFloor) {
        this.#WORLD = next;
        this.#FLOOR = nextFloor;
        this.#rig.rebind(next);
        this.#RECOVERY.rebind(nextFloor);
        this.#contactTarget.body = this.#BODIES[1];
        this.#contactTarget.pads = [this.#BODIES[1].collider(0), this.#BODIES[2].collider(0)];
    }
    injectImpact(push) {
        if (this.#RECOVERY.mode || !Number.isFinite(push.x) || !Number.isFinite(push.z)) return;
        const direction = new Vector3(push.x, 0, push.z);
        const speed = direction.length();
        if (!speed) return;
        this.#elapsed = 0;
        const body = this.#BODIES[1];
        this.receiveImpact(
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
    }
    resetSeries() {
        this.#chain = this.#combo = '';
        this.#previousKick = null;
        this.#comboUntil = 0;
        this.#stamina.load(STAMINA.max, 0);
        this.#exhaustedUntil = 0;
    }
    get hipHeight() {
        return this.#BODIES[0].translation().y;
    }
    get recovering() {
        return Boolean(this.#RECOVERY.mode);
    }
    target() {
        return this.#contactTarget;
    }
    get root() {
        return this.#ROOT;
    }
    get visibleKick() {
        return this.#action && this.#action.phase >= 0.34 ? this.#last : null;
    }
    get visibleWindup() {
        return this.#action && this.#action.phase >= 0.19 && this.#action.phase < 0.36;
    }
    get opening() {
        return CombatRules.counter(this.#action);
    }
    announceCounter(counter) {
        this.#last.counter = counter;
    }
    get phase() {
        return this.#action?.phase ?? 0;
    }
    get hits() {
        return this.#hits;
    }
}

/** Practice keeps its original bag; both match athletes use the same physical contact rule. */
export class Dojang {
    static #createWorld(platform) {
        const world = new RAPIER.World(new Vector3(0, -GRAVITY));
        world.timestep = DT;
        const groups = 0x20005;
        if (platform) {
            const floor = world.createCollider(
                RAPIER.ColliderDesc.cylinder(0.65, platform.radius)
                    .setTranslation(0, -0.65, 0)
                    .setCollisionGroups(groups),
            );
            return { world, floor };
        }
        const floor = world.createCollider(
            RAPIER.ColliderDesc.cuboid(8, 0.05, 8).setTranslation(0, -0.05, 0).setCollisionGroups(groups),
        );
        for (const sign of [-1, 1]) {
            world.createCollider(
                RAPIER.ColliderDesc.cuboid(0.12, 3, 4)
                    .setTranslation(sign * (COURT.x + 0.12), 3, 0)
                    .setCollisionGroups(groups),
            );
            world.createCollider(
                RAPIER.ColliderDesc.cuboid(5, 3, 0.12)
                    .setTranslation(0, 3, sign * (COURT.z + 0.12))
                    .setCollisionGroups(groups),
            );
        }
        return { world, floor };
    }
    #online;
    #duel;
    #world;
    #floor;
    #ring;
    #boards;
    #arcade;
    #bag;
    #pad;
    #opponent;
    #practiceTarget;
    #bagPoise;
    #fighter;
    #pendingPush;
    #remaining;
    #elapsed;
    #nextAttack;
    #playerHealth;
    #opponentHealth;
    #phase;
    #reason;
    #ending;
    #winner;
    #neutral;
    #tactics = new Tactics();
    #aiStrike;
    #rival;
    #history;
    constructor({ pace, mode = 'practice', tourStage, best = 0, onlineMode = 'sparring', history } = {}) {
        this.#history = history;
        if (
            tourStage !== undefined &&
            (!['match', 'ring'].includes(mode) || !Number.isInteger(tourStage) || !TOUR_RIVALS[tourStage])
        )
            throw new RangeError('Invalid local tour stage');
        this.#online = mode === 'online';
        if (this.#online && !['sparring', 'ring'].includes(onlineMode)) throw new RangeError('Invalid online mode');
        if (mode === 'ring' || (this.#online && onlineMode === 'ring')) this.#ring = new RingMatch();
        this.#rival = this.#ring
            ? TOUR_RIVALS[tourStage ?? 1]
            : tourStage === undefined
              ? QUICK
              : TOUR_RIVALS[tourStage];
        this.#duel = this.#online || mode === 'match' || !!this.#ring;
        ({ world: this.#world, floor: this.#floor } = Dojang.#createWorld(this.#ring));
        this.#bagPoise = new Poise();
        if (mode === 'break' || mode === 'moving') {
            if (mode === 'moving') this.#arcade = new BoardArcade(HZ);
            this.#boards = new BoardRack(this.#world, best, mode === 'moving');
            this.#practiceTarget = this.#boards;
        } else if (!this.#duel) {
            this.#bag = this.#world.createRigidBody(
                RAPIER.RigidBodyDesc.dynamic()
                    .setTranslation(...CENTER.toArray())
                    .lockRotations()
                    .setGravityScale(0)
                    .setLinearDamping(3)
                    .setCcdEnabled(true),
            );
            this.#pad = this.#world.createCollider(
                RAPIER.ColliderDesc.cylinder(0.8, 0.26).setMass(42).setRestitution(0.32).setCollisionGroups(0x40001),
                this.#bag,
            );
            this.#practiceTarget = { body: this.#bag, pads: [this.#pad] };
        }
        this.#fighter = new Fighter({
            world: this.#world,
            floor: this.#floor,
            pace: pace,
            startX: -0.55,
            target: () => (this.#duel ? this.#opponent.target() : this.#practiceTarget),
            // Every limb collides with the floor and the opposing articulated body.
            // Own limbs do not collide with one another.
            groups: this.#boards ? BoardRack.collisionGroups : () => 0x10006,
        });
        if (this.#duel) {
            this.#opponent = new Fighter({
                world: this.#world,
                floor: this.#floor,
                startX: 0.58,
                facing: Math.PI,
                target: () => this.#fighter.target(),
                groups: () => 0x40003,
            });
        }
        this.#pendingPush = null;
        this.#remaining = 0;
        this.#elapsed = 0;
        this.#nextAttack = this.#rival.first;
        this.#playerHealth = MATCH.health;
        this.#opponentHealth = MATCH.health;
        this.#phase = 'fighting';
        this.#reason = null;
        this.#ending = 0;
        this.#winner = null;
        this.#neutral = { x: 0, z: 0 };
        this.#aiStrike = 0;
    }
    #result() {
        const lost = this.#ring?.loss;
        this.#winner = lost
            ? { player: 'opponent', opponent: 'player', both: 'draw' }[lost]
            : this.#playerHealth === this.#opponentHealth
              ? 'draw'
              : this.#playerHealth > this.#opponentHealth
                ? 'player'
                : 'opponent';
        this.#phase = 'result';
    }
    #opponentInput() {
        const difference = new Vector3().copy(this.#fighter.root).sub(this.#opponent.root).setY(0);
        const distance = difference.length();
        const direction = difference.normalize();
        if (this.#rival.adapt)
            this.#tactics.observe(this.#elapsed, this.#fighter.root, direction, this.#fighter.visibleKick);
        const style = this.#tactics.plan(this.#rival);
        let speed = distance > style.range ? style.approach : distance < 0.82 ? -0.5 : 0;
        if (style.retreat && this.#nextAttack - this.#elapsed > 0.48) speed = distance < style.retreat ? -0.6 : 0;
        if (style.press && distance > style.range && this.#aiStrike > 0) speed = style.press;
        if (style.evade && this.#fighter.visibleWindup && distance < 1.25) speed = -style.evade;
        const intercept = style.intercept && (this.#fighter.visibleWindup || this.#fighter.opening === '회피');
        if (intercept && distance <= 1.22) speed = 0;
        if (this.#opponent.phase) speed = 0;
        const input = { x: direction.x * speed, z: direction.z * speed };
        this.#ring?.steer(
            input,
            this.#opponent.root,
            direction,
            distance,
            !this.#opponent.phase && !this.#opponent.recovering,
        );
        if (
            this.#elapsed >= this.#nextAttack - (intercept ? 0.32 : 0) &&
            !this.#opponent.phase &&
            !this.#opponent.recovering &&
            !this.#fighter.recovering &&
            distance <= 1.22
        ) {
            const [kind, delay] = style.beats[this.#aiStrike++ % style.beats.length];
            this.#nextAttack = this.#elapsed + delay;
            input.attack = {
                kind,
                target: new Vector3().copy(this.#fighter.target().body.translation()).addScaledVector(direction, -0.14),
            };
        }
        return input;
    }
    snapshot() {
        const frame = this.#fighter.snapshot();
        if (this.#boards) {
            const boards = this.#boards.snapshot();
            if (this.#arcade) boards.arcade = this.#arcade.snapshot();
            return { ...frame, boards };
        }
        if (!this.#duel) return { ...frame, targetPoise: this.#bagPoise.snapshot() };
        const opponent = this.#opponent.snapshot();
        return {
            ...frame,
            opponent,
            targetPoise: opponent.poise,
            match: {
                ...(this.#ring ? { ring: this.#ring.snapshot(this.#fighter.root, this.#opponent.root) } : {}),
                maxHealth: MATCH.health,
                duration: MATCH.duration,
                playerHealth: this.#playerHealth,
                opponentHealth: this.#opponentHealth,
                phase: this.#phase,
                reason: this.#reason,
                remaining: Math.max(0, MATCH.duration - this.#elapsed),
                winner: this.#winner,
            },
        };
    }
    // A display sample only. It never enters the checkpoint or the next tick.
    #contactPose;
    get contactPose() {
        return this.#contactPose;
    }
    advance(input) {
        this.#contactPose = null;
        if (this.#phase === 'result') return this.snapshot();
        const dt = Math.max(0, input.dt);
        const stepTime = Math.min(0.1, dt);
        // Real player input expires on the Worker consumption clock, before
        // catch-up physics. Deterministic direct runs and AI retain their dt.
        this.#fighter.advanceInputTime(Math.max(0, input.inputElapsed ?? dt));
        this.#opponent?.advanceInputTime(this.#online ? Math.max(0, input.inputElapsed ?? dt) : dt);
        if (this.#online && this.#phase === 'fighting') this.#opponent.queue(input.remote ?? this.#neutral);
        if (this.#phase === 'fighting') this.#fighter.queue(input);
        if (this.#bag && input.push) this.#pendingPush = input.push;
        this.#remaining += stepTime;
        while (this.#remaining >= DT && this.#phase !== 'result') {
            this.#remaining -= DT;
            const cmd = this.#boards ? this.#boards.approach(this.#fighter.root.x, input, this.#fighter.root.z) : input;
            const a = this.#fighter.prepare(this.#phase === 'fighting' ? cmd : this.#neutral, this.#ring);
            let b;
            if (this.#duel) {
                const command =
                    this.#phase === 'fighting'
                        ? this.#online
                            ? (input.remote ?? this.#neutral)
                            : this.#opponentInput()
                        : this.#neutral;
                if (!this.#online) this.#opponent.queue(command);
                b = this.#opponent.prepare(command, this.#ring);
            }
            if (this.#bag)
                this.#bag.applyImpulse(
                    CENTER.clone()
                        .sub(this.#bag.translation())
                        .multiplyScalar(900 * DT)
                        .addScaledVector(this.#bag.linvel(), -180 * DT),
                    true,
                );
            this.#boards?.advance(DT, this.#arcade?.stage, this.#fighter.root);
            this.#world.step();
            const redOpening = this.#opponent?.opening;
            const blueOpening = this.#fighter.opening;
            const playerHit = this.#fighter.finish(a);
            if (this.#arcade) {
                this.#arcade.step(this.#boards.last);
                if (this.#arcade.ended) this.#phase = 'result';
            }
            if (this.#boards?.rearm(this.#fighter.phase)) this.#fighter.resetSeries();
            if (this.#pendingPush) {
                this.#fighter.injectImpact(this.#pendingPush);
                this.#pendingPush = null;
            }
            if (this.#bag) {
                this.#bagPoise.tick(DT);
                if (playerHit) {
                    this.#bagPoise.hit(playerHit.poiseDamage);
                    this.#substepPose(true);
                }
            }
            if (this.#duel) {
                const opponentHit = this.#opponent.finish(b);
                if (this.#phase === 'ending') {
                    this.#ending += DT;
                    if (this.#ending >= MATCH.koSeconds) this.#result();
                    else this.#substepPose(false);
                    continue;
                }
                if (playerHit) {
                    playerHit.interrupt = !opponentHit && redOpening === '선제';
                    this.#fighter.announceCounter(opponentHit ? '맞받기' : redOpening);
                }
                if (opponentHit) {
                    opponentHit.interrupt = !playerHit && blueOpening === '선제';
                    this.#opponent.announceCounter(playerHit ? '맞받기' : blueOpening);
                }
                // Both contacts resolve from the same physics step before evaluating KO.
                if (playerHit && !this.#opponent.recovering)
                    this.#opponentHealth = Math.max(0, this.#opponentHealth - playerHit.damage);
                if (opponentHit && !this.#fighter.recovering)
                    this.#playerHealth = Math.max(0, this.#playerHealth - opponentHit.damage);
                if (playerHit)
                    this.#opponent.receiveImpact(
                        playerHit,
                        this.#opponentHealth === 0,
                        false,
                        this.#ring?.transfer(playerHit),
                    );
                if (opponentHit)
                    this.#fighter.receiveImpact(
                        opponentHit,
                        this.#playerHealth === 0,
                        false,
                        this.#ring?.transfer(opponentHit),
                    );
                this.#elapsed = Math.min(MATCH.duration, this.#elapsed + DT);
                const ko = !this.#playerHealth || !this.#opponentHealth;
                this.#ring?.resolve(
                    this.#fighter,
                    this.#opponent,
                    this.#elapsed,
                    !this.#playerHealth,
                    !this.#opponentHealth,
                );
                if (ko || this.#ring?.loss) {
                    this.#phase = 'ending';
                    this.#reason = ko && this.#ring?.loss === 'both' ? 'ring-ko' : ko ? 'ko' : 'ring';
                    this.#fighter.cancelAction();
                    this.#opponent.cancelAction();
                } else if (this.#elapsed >= MATCH.duration - DT / 2) {
                    this.#elapsed = MATCH.duration;
                    this.#reason = 'time';
                    this.#result();
                }
                this.#substepPose(playerHit || opponentHit, this.#ring?.loss);
            }
        }
        const frame = this.snapshot();
        this.#history?.capture(frame);
        return frame;
    }
    #substepPose(contact, crossing) {
        if (!contact && (!this.#history || this.#remaining < DT)) return;
        const action = this.#online && (this.#fighter.phase || this.#opponent.phase || this.#phase === 'ending');
        if (!contact && !crossing && !(action && Math.round(this.#remaining / DT) % 2 === 0)) return;
        const frame = this.snapshot();
        if (contact) {
            const body = ({ root, bag, parts }) => ({ root, bag, parts });
            this.#contactPose = {
                clock: frame.clock,
                ...body(frame),
                opponent: frame.opponent && body(frame.opponent),
            };
        }
        if (this.#remaining >= DT) this.#history?.capture(frame);
    }
    checkpoint() {
        const meta = {
            remaining: this.#remaining,
            elapsed: this.#elapsed,
            nextAttack: this.#nextAttack,
            playerHealth: this.#playerHealth,
            opponentHealth: this.#opponentHealth,
            phase: this.#phase,
            reason: this.#reason,
            ending: this.#ending,
            winner: this.#winner,
            ring: this.#ring?.capture(),
            tactics: this.#tactics.capture(),
            aiStrike: this.#aiStrike,
            pendingPush: this.#pendingPush,
            blue: this.#fighter.capture(),
            red: this.#opponent.capture(),
        };
        const head = new TextEncoder().encode(
            JSON.stringify(meta, (_, v) => (v === Infinity ? '#inf' : v === -Infinity ? '#-inf' : v)),
        );
        const raw = this.#world.takeSnapshot(),
            out = new Uint8Array(4 + head.length + raw.length);
        new DataView(out.buffer).setUint32(0, head.length, true);
        out.set(head, 4);
        out.set(raw, 4 + head.length);
        return out;
    }
    restore(buf) {
        this.#contactPose = null;
        const size = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0, true);
        const d = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + size)), (_, v) =>
            v === '#inf' ? Infinity : v === '#-inf' ? -Infinity : v,
        );
        const old = this.#world;
        this.#world = RAPIER.World.restoreSnapshot(buf.subarray(4 + size));
        this.#floor = this.#world.getCollider(this.#floor.handle);
        this.#fighter.rebind(this.#world, this.#floor);
        this.#opponent.rebind(this.#world, this.#floor);
        this.#tactics.load(d.tactics);
        this.#ring?.load(d.ring);
        this.#fighter.load(d.blue);
        this.#opponent.load(d.red);
        this.#history?.rewind(d.blue.scalars.clock);
        ({
            remaining: this.#remaining,
            elapsed: this.#elapsed,
            nextAttack: this.#nextAttack,
            playerHealth: this.#playerHealth,
            opponentHealth: this.#opponentHealth,
            phase: this.#phase,
            reason: this.#reason,
            ending: this.#ending,
            winner: this.#winner,
            aiStrike: this.#aiStrike,
            pendingPush: this.#pendingPush,
        } = d);
        old.free();
    }
    free() {
        return this.#world.free();
    }
}
