import { MathUtils, Vector3, Quaternion } from 'three';

const { sin, cos, PI } = Math;
const { smoothstep: ease, lerp: mix } = MathUtils;
const X = new Vector3(1, 0, 0);
const pulse = (t, center, width) => 1 - ease(Math.abs(t - center), 0, width);
const beat = (t, a, b, c, d) => ease(t, a, b) - ease(t, c, d);
const guard = (lift = 1) => [
    [0.25, 0.38 * lift, 0.25],
    [0.34, 0.33 * lift, -0.22],
];

// All motion is sampled in seconds. A new frame can be sought directly, including the
// return to the starting pose after the shader warm-up or a replay.
export class EntranceCuts {
    #set;
    #stage;
    #frames;
    #spin = new Quaternion();

    constructor(set, stage) {
        this.#set = set;
        this.#stage = stage;
        if (stage === 0) {
            const head = set.red[2];
            const rim = head.children.find((m) => m.geometry?.type === 'RingGeometry');
            this.#frames = head.children
                .filter((m) => m.material === rim.material)
                .map((mesh) => ({ mesh, p: mesh.position.clone(), q: mesh.quaternion.clone() }));
        }
    }

    paint(t) {
        const s = this.#set;
        const hero = { x: -1.12, y: 0.93, yaw: -0.41, hands: guard(0.8) };
        const rival = { x: 0.61, y: 0.93, yaw: -PI + 0.31, hands: guard() };
        const blue = {},
            red = {};
        if (this.#stage === 0) this.#minjae(t, hero, rival, blue, red);
        else if (this.#stage === 1) this.#haram(t, hero, rival, blue, red);
        else if (this.#stage === 2) this.#taesan(t, hero, rival, blue, red);
        else this.#seojin(t, hero, rival, blue, red);
        s.hero.pose(hero);
        s.coach.pose(rival);
        s.draw(t, blue, red);
    }

    // Fold the knee before driving the foot out. The support ankle remains on the mat.
    #kick(actor, chamber, reach, high, leg = 1) {
        const side = leg === 1 ? -1 : 1;
        actor.feet = [
            [-0.05, 0.094 - actor.y, 0.15],
            [0.11, 0.094 - actor.y, -0.15],
        ];
        actor.feet[leg] = [
            mix(actor.feet[leg][0], 0.26, chamber) + 0.56 * reach,
            mix(0.094 - actor.y, 0.045, chamber) + high * reach,
            side * (0.15 + 0.085 * (chamber - reach)),
        ];
        actor.footPitch = [0, 0];
        actor.footPitch[leg] = 1.28 * reach - 0.27 * (chamber - reach);
        actor.lean = 0.09 - 0.12 * chamber - 0.37 * reach;
        actor.nod = -actor.lean * 0.88;
        actor.hands[leg][0] -= 0.34 * reach;
        actor.hands[leg][1] -= 0.22 * reach;
    }

    #minjae(t, h, r, b, eyes) {
        const s = this.#set;
        const fix = beat(t, 0.21, 0.54, 0.89, 1.2) + beat(t, 3.61, 3.89, 4.02, 4.36);
        const angle =
            -0.25 * (1 - ease(t, 0.5, 0.7)) + 0.48 * beat(t, 2.61, 2.8, 3.88, 4) - 0.08 * pulse(t, 4.01, 0.08);
        this.#spin.setFromAxisAngle(X, angle);
        for (const { mesh, p, q } of this.#frames) {
            mesh.position.copy(p).applyQuaternion(this.#spin);
            // As the frames slip, they swing forward past the spherical eyeballs.
            mesh.position.x += 0.008 + 0.095 * Math.abs(angle);
            mesh.quaternion.multiplyQuaternions(this.#spin, q);
        }
        const look = 1 - ease(t, 1.03, 1.32) + ease(t, 2.56, 2.92);
        r.yaw += 0.84 * look;
        r.headYaw = 0.35 * look - 0.58 * ease(t, 4.16, 4.45);
        const recoil = pulse(t, 2.7, 0.18);
        r.y -= 0.12 * pulse(t, 1.53, 0.26) + 0.1 * recoil;
        this.#kick(r, beat(t, 1.5, 1.9, 2.43, 2.69), beat(t, 1.91, 2.07, 2.28, 2.5), 0.31);
        r.hands[1] = r.hands[1].map((x, i) => mix(x, [0.35, 0.622, -0.144][i], fix));
        r.nod += 0.15 * fix + 0.24 * recoil;
        r.roll = -0.22 * beat(t, 3.15, 3.49, 3.63, 3.85);
        eyes.blink = pulse(t, 0.57, 0.11) + pulse(t, 3.96, 0.08);
        eyes.wide = 0.58 * beat(t, 2.78, 3.05, 3.65, 3.92);
        eyes.gaze = -0.57 * eyes.wide;
        h.lean = -0.29 * beat(t, 2.05, 2.22, 2.46, 2.85);
        b.wide = pulse(t, 2.23, 0.31);
        if (t < 1.27) s.frame(0.55, 1.48, 0, 1.1 - 0.23 * ease(t, 0.06, 0.9));
        else if (t < 2.86) s.frame(-0.22, 0.99, 0, 2.4 - 0.16 * pulse(t, 2.13, 0.34), 0, 0.115);
        else s.frame(0.58, 1.55, 0, 0.76 + 0.29 * ease(t, 3.82, 4.41));
    }

    #haram(t, h, r, b, eyes) {
        const s = this.#set;
        const spinUp = t * 17;
        r.yaw += 0.52 * (1 - ease(t, 0.54, 0.81));
        r.headYaw = -0.25;
        r.y += 0.051 * sin(spinUp) * (1 - ease(t, 0.66, 0.89));
        r.hands = guard();
        const beatIndex = Math.max(0, Math.min(2, Math.floor((t - 0.78) / 0.56)));
        const phase = (t - 0.78) / 0.56 - beatIndex;
        const thrust = beat(phase, 0.23, 0.4, 0.55, 0.77);
        const windup = beat(phase, 0, 0.26, 0.71, 1);
        this.#kick(r, windup, thrust, [0.08, 0.35, 0.24][beatIndex], 1 - (beatIndex % 2));
        r.y -= 0.06 * pulse(phase, 0.03, 0.19);
        h.lean = -0.23 * thrust;
        h.nod = -0.1 * windup;
        h.hands = guard(0.8 + 0.5 * thrust);
        b.wide = windup;
        const snag = beat(t, 2.3, 2.58, 3.2, 3.69);
        const lurch = beat(t, 2.5, 2.88, 3.1, 3.58);
        r.feet[1][2] += snag * 0.37;
        r.feet[1][1] += snag * 0.12;
        r.y -= lurch * 0.29;
        r.feet[0][1] += lurch * 0.29;
        r.feet[1][1] += lurch * 0.29;
        r.lean += 0.88 * lurch;
        r.nod += -0.6 * lurch;
        r.tilt = -0.24 * lurch;
        const wave = (t - 2.46) * 12;
        for (const [i, side] of [1, -1].entries()) {
            const swing = [0.25 + 0.29 * side * sin(wave), 0.32 + 0.36 * side * cos(wave), side * 0.48];
            r.hands[i] = r.hands[i].map((v, k) => mix(v, swing[k], snag));
        }
        eyes.wide = lurch;
        eyes.gaze = 0.8 * pulse(t, 3.93, 0.3);
        r.headYaw += 1.26 * ease(t, 3.3, 3.79) - 0.76 * ease(t, 4.15, 4.41);
        r.roll = 0.18 * pulse(t, 3.95, 0.25);
        eyes.blink = pulse(t, 4.17, 0.09);
        if (t < 0.78) s.frame(0.55, 1.46, 0, 1.39 - 0.33 * ease(t, 0, 0.67), -0.27);
        else if (t < 3.69) s.frame(-0.19, 0.98 - 0.18 * lurch, 0, 2.4 - 0.11 * thrust, 0, 0.145);
        else s.frame(0.55, 1.48, 0, 1.25 - 0.18 * ease(t, 3.69, 4.13));
    }

    #taesan(t, h, r, b, eyes) {
        const s = this.#set;
        const impact = 2.43;
        const retreat = ease(t, 0.56, 1.64);
        const returnStep = ease(t, 1.95, 2.38);
        const brace = pulse(t, 1.91, 0.39);
        const launch = beat(t, 2.06, 2.29, 2.96, 3.27);
        const kick = beat(t, 2.28, impact, 2.72, 3.06);
        r.x = 0.79 + 0.95 * retreat - 0.99 * returnStep;
        r.y -= 0.16 * brace + 0.09 * pulse(t, 3.25, 0.22);
        this.#kick(r, launch, kick, 0.21);
        if (t < 2.28) {
            // The rear foot moves first on the retreat and returns as the pivot.
            const slide = 0.95 * retreat;
            for (const [i, foot] of r.feet.entries()) {
                const step = ease(t, 0.56 + 0.51 * i, 1.12 + 0.52 * i);
                foot[0] += slide - 0.95 * step;
                foot[1] += 0.13 * sin(PI * step) + 0.18 * sin(PI * returnStep) * (1 - i);
            }
        }
        r.lean += 0.3 * brace;
        r.nod += 0.15 * brace;
        r.headYaw = 0.8 * (1 - ease(t, 0.32, 0.67)) + 0.7 * ease(t, 3.22, 3.7);
        r.roll = 0.1 * ease(t, 3.71, 4.12);
        eyes.blink = pulse(t, 1.78, 0.16) + pulse(t, 4.07, 0.14);
        eyes.gaze = -0.45;
        const u = Math.max(0, t - impact - 0.065);
        s.bag.visible = u < 0.55;
        s.bag.position.set(-0.33 - 6.2 * u, 1.2 + 4.25 * u - 4.9 * u * u, 0.25 + 1.4 * u);
        s.bag.rotation.z = 0.042 * sin(4 * t) + u * 5.2;
        const squash = pulse(t, impact + 0.04, 0.08);
        s.bag.scale.set(1 - 0.22 * squash, 1 + 0.05 * squash, 1 + 0.13 * squash);
        h.x = -1.67;
        h.z = -0.34;
        const duck = beat(t, 2.36, 2.62, 3, 3.47);
        h.y -= 0.52 * duck;

        h.lean = 0.62 * duck;
        h.hands = [
            [0.13, 0.45 + 0.3 * duck, 0.24],
            [0.19, 0.45 + 0.3 * duck, -0.24],
        ];
        b.blink = duck;
        h.nod = 0.37 * duck;
        if (t < 0.56) s.frame(0.74, 1.56, 0, 0.82, -0.54, 0.03);
        else if (t < 3.39) {
            const hit = pulse(t, impact + 0.03, 0.107);
            s.frame(0.08 - 0.3 * ease(u, 0.09, 0.46), 1.04 - 0.05 * hit, 0, 2.66 - 0.18 * hit, 0.04, 0.115);
        } else s.frame(0.652, 1.42, 0, 1.35 + 0.23 * ease(t, 3.4, 4.5), -0.4, 0.08);
    }

    #seojin(t, h, r, b, eyes) {
        const s = this.#set;
        // The challenger leads twice. On the third exchange the master moves first.
        h.x = -0.94;
        r.x = 0.94;
        h.yaw = -0.4;
        r.yaw = -PI + 0.4;
        const bow = beat(t, 0.08, 0.41, 0.54, 0.84);
        for (const [i, actor] of [h, r].entries()) {
            const phase = t - 0.11 * i;
            const guardUp = ease(phase, 0.78, 1.08);
            const fake = beat(phase, 1.1, 1.29, 1.45, 1.65);
            const step = beat(phase, 1.77, 2.04, 2.22, 2.53);
            actor.y -= 0.083 * fake + 0.076 * step;
            actor.hands = guard(guardUp);
            const near = 1 - i;
            actor.hands[near][0] += 0.2 * fake;
            actor.hands[near][1] += 0.19 * fake;
            actor.hands[i][1] += 0.16 * step;
            actor.lean = 0.52 * bow + 0.13 * fake;
            actor.nod = 0.25 * bow - 0.1 * fake;
            actor.tilt = 0.075 * (i === 0 ? -1 : 1) * step;
            actor.feet = [
                [-0.11, 0.094 - actor.y, 0.15],
                [0.11, 0.094 - actor.y, -0.15],
            ];
            actor.feet[i][0] += 0.29 * step;
            actor.feet[i][1] += 0.61 * step;
            actor.footPitch = [0, 0];
            actor.footPitch[i] = -0.32 * step;
        }
        if (t >= 2.64) {
            const rush = ease(t, 2.64, 2.85);
            r.x -= 0.6 * rush;
            r.y -= 0.12 * pulse(t, 2.66, 0.12) + 0.11 * pulse(t, 3.4, 0.15);
            this.#kick(r, beat(t, 2.65, 2.83, 3.18, 3.4), beat(t, 2.79, 2.91, 3.14, 3.29), 0.39);
            r.feet[0][1] += 0.14 * sin(rush * PI);
        }
        const shock = ease(t, 2.87, 3.045);
        h.lean -= 0.36 * shock;
        if (t >= 2.64) h.hands = guard(1 - 0.74 * shock);
        b.wide = shock;
        const tilt = ease(t, 3.69, 4.12);
        r.headYaw = 0.83 * ease(t, 3.31, 3.61);
        r.roll = -0.32 * tilt;
        eyes.blink = pulse(t, 3.8, 0.1);
        eyes.gaze = 0.58;
        if (t < 2.64) s.frame(0, 1.02, 0, 2.54 - 0.32 * ease(t, 0, 2.62), 0, 0.05);
        else if (t < 3.52) s.frame(-0.23, 1.27, 0, 1.83 - 0.33 * shock, 0, 0.03);
        else s.frame(0.29, 1.48, 0, 1.22 - 0.13 * tilt, -0.15, 0.055);
    }
}
