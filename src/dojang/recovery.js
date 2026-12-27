import brain from '../controller.json' with { type: 'json' };
import { Vector3, Quaternion } from 'three';
import { createMotionNetwork } from '../../sdk/motion-matching.js';
const { pace: PACING, recover: DATA } = brain;
const PACE = PACING ? createMotionNetwork(PACING, 6, 2) : undefined;
const RISE = createMotionNetwork(DATA.stand, 3, 4);
const V = () => new Vector3();
const CLIP = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

export function createRecovery(root, velocity, bodies, floor, pace = PACE, hz) {
    if (!pace) throw Error('기상 정책 누락');
    const LIMBS = [];
    let groundedTicks = 0,
        progress = 0,
        age = 0,
        mode = '',
        rise = null,
        down = false;
    function enter(next) {
        mode = next;
        if (!next) down = false;
        age = 0;
        rise = null;
    }
    function passive() {
        return mode === 'impact' || mode === 'fall' || mode === 'ko';
    }
    function impact(ko = false) {
        groundedTicks = 0;
        down = false;
        enter(ko ? 'ko' : 'impact');
    }
    function observation(p) {
        const HIP = bodies[0].translation(),
            TOP = bodies[1].translation();
        return [
            p,
            HIP.y,
            Math.hypot(TOP.x - HIP.x, TOP.z - HIP.z) / 0.24,
            Math.min(4, Math.abs(bodies[0].linvel().y)),
            Math.min(12, V().copy(bodies[1].angvel()).length()),
            Math.min(bodies[5].translation().y, bodies[8].translation().y),
        ];
    }
    function update() {
        age++;
        if (!mode) {
            return null;
        }
        if (passive()) {
            const HIP = bodies[0].translation(),
                CHEST = bodies[1].translation();
            root.set(HIP.x, 0, HIP.z);
            velocity.y = 0;
            if (
                HIP.y < 0.38 &&
                CHEST.y < 0.43 &&
                [0, 1, 2].some((i) => floor.contactCollider(bodies[i].collider(0), 0.005))
            ) {
                down = true;
                groundedTicks++;
            }
            if (mode === 'impact') {
                const upright = CHEST.y - HIP.y > 0.18 && HIP.y > 0.69;
                const slow = V().copy(bodies[0].linvel()).length() < 0.85;
                if (down || (age > 22 && !upright) || age > 100) {
                    enter('fall');
                } else if (age > 28 && upright && slow) {
                    enter('settle');
                }
            }
            const [READY] = pace(observation(0));
            if (
                mode === 'fall' &&
                down &&
                groundedTicks >= 0.95 * hz &&
                HIP.y < 0.38 &&
                Math.abs(bodies[0].linvel().y) < 1.5 &&
                READY > 0.56
            ) {
                progress = 0;
                LIMBS.length = 0;
                for (const B of bodies) {
                    LIMBS.push({ center: V().copy(B.translation()), rotation: new Quaternion().copy(B.rotation()) });
                }
                enter('rise');
            }
        } else if (mode === 'rise') {
            const [, RATE] = pace(observation(progress));
            progress = CLIP(progress + CLIP(RATE, 0.58, 1.3) / (1.65 * hz));
            const P = progress;
            const HIP = bodies[0].translation(),
                CHEST = bodies[1].translation();
            rise = RISE([P, CLIP(HIP.y), CLIP(Math.hypot(CHEST.x - HIP.x, CHEST.z - HIP.z) / 0.24)]);
            if (P >= 1 && HIP.y > 0.87) {
                enter('settle');
            }
        } else if (mode === 'settle') {
            const HIP = bodies[0].translation(),
                CHEST = bodies[1].translation();
            if (age >= 6 && HIP.y > 0.86 && CHEST.y > 1.05 && Math.hypot(HIP.x - root.x, HIP.z - root.z) < 0.1) {
                enter('');
            }
        }
        return V();
    }
    function adjust(parts) {
        if (mode !== 'rise') {
            return;
        }
        const GAIN = progress * progress * (3 - 2 * progress);
        for (const [I, P] of parts.entries()) {
            P.center.lerp(LIMBS[I].center, 1 - GAIN);
            P.rotation.slerp(LIMBS[I].rotation, 1 - GAIN);
        }
    }
    function coast() {
        // Passive articulated fall. Remove servo drive, damp residual spin without teleporting.
        for (const B of bodies) {
            const L = V().copy(B.linvel());
            B.applyImpulse(L.multiplyScalar(-0.017 * B.mass()), true);
            B.setAngvel(V().copy(B.angvel()).multiplyScalar(0.977), true);
        }
    }
    return {
        impact,
        rebind(next) {
            floor = next;
        },
        capture() {
            return {
                groundedTicks,
                progress,
                age,
                mode,
                rise,
                down,
                limbs: LIMBS.map((l) => [l.center.toArray(), l.rotation.toArray()]),
            };
        },
        load(d) {
            ({ groundedTicks, progress, age, mode, rise, down } = d);
            LIMBS.splice(
                0,
                Infinity,
                ...d.limbs.map(([p, q]) => ({ center: V().fromArray(p), rotation: new Quaternion().fromArray(q) })),
            );
        },
        passive,
        update,
        adjust,
        coast,
        get mode() {
            return mode;
        },
        get down() {
            return down;
        },
        get footOffset() {
            return rise ? rise[2] : 0;
        },
        get lean() {
            return rise ? rise[1] : 0;
        },
        get lowering() {
            return rise ? 0.944 - CLIP(rise[0], 0.18, 0.944) : 0;
        },
    };
}
