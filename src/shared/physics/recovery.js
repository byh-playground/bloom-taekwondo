import brain from '../../controller.json' with { type: 'json' };
import { Vector3, Quaternion } from 'three';
import { createMotionNetwork } from '../../../sdk/motion-matching.js';
const { pace: PACING, recover: DATA } = brain;
const PACE = PACING ? createMotionNetwork(PACING, 6, 2) : undefined;
const RISE = createMotionNetwork(DATA.stand, 3, 4);

export class Recovery {
    static #clip(x, a = 0, b = 1) {
        return Math.max(a, Math.min(b, x));
    }
    #motion;
    #bodies;
    #floor;
    #pace;
    #hz;
    #LIMBS;
    #groundedTicks;
    #progress;
    #age;
    #mode;
    #rise;
    #down;
    constructor(motion, bodies, floor, pace = PACE, hz) {
        this.#motion = motion;
        this.#bodies = bodies;
        this.#floor = floor;
        this.#pace = pace;
        this.#hz = hz;
        if (!this.#pace) throw Error('기상 정책 누락');
        this.#LIMBS = [];
        this.#groundedTicks = 0;
        this.#progress = 0;
        this.#age = 0;
        this.#mode = '';
        this.#rise = null;
        this.#down = false;
    }
    #enter(next) {
        this.#mode = next;
        if (!next) this.#down = false;
        this.#age = 0;
        this.#rise = null;
    }
    passive() {
        return this.#mode === 'impact' || this.#mode === 'fall' || this.#mode === 'ko';
    }
    impact(ko = false) {
        this.#groundedTicks = 0;
        this.#down = false;
        this.#enter(ko ? 'ko' : 'impact');
    }
    #observation(p) {
        const HIP = this.#bodies[0].translation(),
            TOP = this.#bodies[1].translation();
        return [
            p,
            HIP.y,
            Math.hypot(TOP.x - HIP.x, TOP.z - HIP.z) / 0.24,
            Math.min(4, Math.abs(this.#bodies[0].linvel().y)),
            Math.min(12, new Vector3().copy(this.#bodies[1].angvel()).length()),
            Math.min(this.#bodies[5].translation().y, this.#bodies[8].translation().y),
        ];
    }
    // A sport with a lower stance can report support and posture directly.
    // The rise animation and settle interval still have to complete.
    update(standing) {
        this.#age++;
        if (!this.#mode) {
            return null;
        }
        if (this.passive()) {
            const HIP = this.#bodies[0].translation(),
                CHEST = this.#bodies[1].translation();
            this.#motion.anchor(HIP.x, HIP.z);
            if (
                HIP.y < 0.38 &&
                CHEST.y < 0.43 &&
                [0, 1, 2].some((i) => this.#floor.contactCollider(this.#bodies[i].collider(0), 0.005))
            ) {
                this.#down = true;
                this.#groundedTicks++;
            }
            if (this.#mode === 'impact') {
                const upright = CHEST.y - HIP.y > 0.18 && HIP.y > 0.69;
                const slow = new Vector3().copy(this.#bodies[0].linvel()).length() < 0.85;
                if (this.#down || (this.#age > 22 && !upright) || this.#age > 100) {
                    this.#enter('fall');
                } else if (this.#age > 28 && upright && slow) {
                    this.#enter('settle');
                }
            }
            const [READY] = this.#pace(this.#observation(0));
            if (
                this.#mode === 'fall' &&
                this.#down &&
                this.#groundedTicks >= 0.95 * this.#hz &&
                HIP.y < 0.38 &&
                Math.abs(this.#bodies[0].linvel().y) < 1.5 &&
                READY > 0.56
            ) {
                this.#progress = 0;
                this.#LIMBS.length = 0;
                for (const B of this.#bodies) {
                    this.#LIMBS.push({
                        center: new Vector3().copy(B.translation()),
                        rotation: new Quaternion().copy(B.rotation()),
                    });
                }
                this.#enter('rise');
            }
        } else if (this.#mode === 'rise') {
            const [, RATE] = this.#pace(this.#observation(this.#progress));
            this.#progress = Recovery.#clip(this.#progress + Recovery.#clip(RATE, 0.58, 1.3) / (1.65 * this.#hz));
            const P = this.#progress;
            const HIP = this.#bodies[0].translation(),
                CHEST = this.#bodies[1].translation();
            this.#rise = RISE([
                P,
                Recovery.#clip(HIP.y),
                Recovery.#clip(Math.hypot(CHEST.x - HIP.x, CHEST.z - HIP.z) / 0.24),
            ]);
            if (P >= 1 && (standing ?? HIP.y > 0.87)) {
                this.#enter('settle');
            }
        } else if (this.#mode === 'settle') {
            const HIP = this.#bodies[0].translation(),
                CHEST = this.#bodies[1].translation();
            if (
                this.#age >= 6 &&
                (standing ?? (HIP.y > 0.86 && CHEST.y > 1.05)) &&
                this.#motion.distance(HIP.x, HIP.z) < 0.1
            ) {
                this.#enter('');
            }
        }
        return new Vector3();
    }
    adjust(parts) {
        if (this.#mode !== 'rise') {
            return;
        }
        const GAIN = this.#progress * this.#progress * (3 - 2 * this.#progress);
        for (const [I, P] of parts.entries()) {
            P.center.lerp(this.#LIMBS[I].center, 1 - GAIN);
            P.rotation.slerp(this.#LIMBS[I].rotation, 1 - GAIN);
        }
    }
    coast() {
        // Passive articulated fall. Remove servo drive, damp residual spin without teleporting.
        for (const B of this.#bodies) {
            const L = new Vector3().copy(B.linvel());
            B.applyImpulse(L.multiplyScalar(-0.017 * B.mass()), true);
            B.setAngvel(new Vector3().copy(B.angvel()).multiplyScalar(0.977), true);
        }
    }
    rebind(next) {
        this.#floor = next;
    }
    capture() {
        return {
            groundedTicks: this.#groundedTicks,
            progress: this.#progress,
            age: this.#age,
            mode: this.#mode,
            rise: this.#rise,
            down: this.#down,
            limbs: this.#LIMBS.map((l) => [l.center.toArray(), l.rotation.toArray()]),
        };
    }
    load(d) {
        ({
            groundedTicks: this.#groundedTicks,
            progress: this.#progress,
            age: this.#age,
            mode: this.#mode,
            rise: this.#rise,
            down: this.#down,
        } = d);
        this.#LIMBS.splice(
            0,
            Infinity,
            ...d.limbs.map(([p, q]) => ({
                center: new Vector3().fromArray(p),
                rotation: new Quaternion().fromArray(q),
            })),
        );
    }
    get mode() {
        return this.#mode;
    }
    get down() {
        return this.#down;
    }
    get footOffset() {
        return this.#rise ? this.#rise[2] : 0;
    }
    get lean() {
        return this.#rise ? this.#rise[1] : 0;
    }
    get lowering() {
        return this.#rise ? 0.944 - Recovery.#clip(this.#rise[0], 0.18, 0.944) : 0;
    }
}
