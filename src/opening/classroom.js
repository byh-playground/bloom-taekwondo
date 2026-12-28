import { Group, MathUtils } from 'three';
import { openingLesson } from './film.js';
import { Pupils } from './pupils.js';

const { sin, cos, PI } = Math;
const { smoothstep: ease, lerp: mix } = MathUtils;
const pulse = (t, c, w) => 1 - ease(Math.abs(t - c), 0, w);
const beat = (t, a, b, c, d) => ease(t, a, b) - ease(t, c, d);
const pair = (x, y, z) => [
    [x, y, z],
    [x, y, -z],
];

// The blue lead already counts as one member. Each other seat is filled only
// once, with the new cohort entering after the existing pupils.
export class ClassroomCut {
    #set;
    #stage;
    #existing;
    #count;
    #class;
    #group = new Group();
    constructor(set, stage, before, after) {
        this.#set = set;
        this.#stage = stage;
        this.#existing = before - 1;
        this.#count = after - 1;
        this.#class = new Pupils(this.#group, this.#count);
        set.world.add(this.#group);
    }
    set visible(value) {
        this.#group.visible = value;
    }
    paint(t) {
        const s = this.#set;
        const h = { x: -0.69, y: 0.945, yaw: -0.81 },
            c = { x: -1.72, y: 0.955, yaw: -0.62 };
        const b = {},
            r = {};
        s.tv.visible = true;
        s.screen.visible = false;
        s.roll.visible = s.strip.visible = this.#stage === 2;
        this.#class.begin();
        if (this.#stage === 3) this.#finale(t, h, c, b, r);
        else this.#welcome(t, h, c, b, r);
        this.#class.end();
        s.hero.pose(h);
        s.coach.pose(c);
        s.draw(t, b, r);
    }

    #welcome(t, h, c, b, r) {
        const s = this.#set,
            stage = this.#stage;
        const pull = ease(t, 0.12, 1.1);
        const turn = ease(t, 0.45, 1);
        h.headYaw = mix(-0.8, 0.49, turn);
        h.nod = mix(0.32, 0.19, turn);
        h.lean = 0.05;
        h.roll = 0.18 * pulse(t, 0.8, 0.29);
        b.wide = pulse(t, 0.86, 0.38);
        const salute = beat(t, 1.15, 1.45, 2.32, 2.73);
        h.hands = [
            [0.27, 0.23 + 0.5 * salute, 0.26 + 0.18 * salute + 0.075 * sin(19 * t) * salute],
            [0.19, 0.22, -0.19],
        ];
        c.hands = pair(0.35, 0.23, 0.15);
        c.nod = 0.22;
        c.lean = 0.17;
        if (stage === 0) {
            // A single child mirrors the hero's first bow, a half beat behind.
            const bow = beat(t, 2.28, 2.69, 3.05, 3.41);
            h.lean += 0.7 * bow;
            h.nod += 0.11 * bow;
            h.y -= 0.046 * bow;
            const greet = ease(t, 3.53, 3.93);
            h.hands[0][1] -= 0.21 * bow;
            c.hands = pair(0.28, 0.23 + 0.56 * greet, 0.155 + 0.24 * greet);
            c.lean -= 0.34 * greet;
            r.blink = greet;
            const cut = ease(t, 2.13, 2.48);
            s.frame(
                mix(-0.53, 0.13, pull),
                mix(1.22, 0.93, pull),
                0.06,
                mix(0.92, 2.58, pull) - 0.33 * cut,
                -0.05,
                0.08 + 0.043 * pull,
            );
        } else {
            h.x = -1.09;
            h.z = stage === 2 ? -0.75 : 0.13;
            const clap = ease(t, 2.62, 3.13),
                swing = 0.5 + 0.5 * cos(t * 19);
            h.hands[0][2] = mix(h.hands[0][2], 0.09 + 0.165 * swing, clap);
            h.hands[1][2] = -mix(0.19, 0.09 + 0.165 * swing, clap);
            h.hands[0][0] = h.hands[1][0] = 0.31;
            h.y += 0.045 * swing * clap;
            c.x = -2.02;
            c.z = -0.4;
            if (stage === 1) {
                const cheer = ease(t, 1.9, 2.63);
                c.y += 0.088 * cheer * Math.abs(sin(t * 8));
                c.hands = pair(0.25, 0.26 + 0.55 * cheer, 0.16 + 0.3 * cheer);
                c.lean -= 0.28 * cheer;
                r.blink = pulse(t, 2.83, 0.12);
            } else {
                const unroll = ease(t, 0.31, 2.3),
                    stand = ease(t, 2.31, 2.88);
                const x = mix(0.74, -1.74, unroll);
                s.roll.position.set(x, 0.18, 1.18);
                s.roll.rotation.z = unroll * 15;
                s.strip.position.set((0.83 + x) * 0.5, 0.044, 1.18);
                s.strip.scale.x = 0.83 - x;
                c.x = x - 0.52;
                c.z = 1.18;
                c.y = 0.57 + 0.38 * stand;
                c.lean = 1.05 - stand * 1.16;
                c.yaw = -0.05 - 0.34 * stand;
                c.hands = pair(0.51, -0.24 + 0.95 * stand, 0.24);
                c.feet = [1, -1].map((side) => [
                    side * 0.22 * cos(unroll * 4 * PI),
                    0.09 - c.y + 0.15 * Math.max(0, side * sin(unroll * 4 * PI)),
                    side * 0.18,
                ]);
                r.wide = pulse(t, 2.52, 0.25);
            }
            const settle = ease(t, 2.5, 4.36);
            const height = stage === 1 ? 3.43 : 3.94;
            s.frame(
                mix(stage === 1 ? -0.97 : 0.63, 0.18, pull) - 0.16 * settle,
                mix(stage === 1 ? 1.22 : 0.5, 0.91, pull),
                stage === 1 ? 0.02 : 0.87 * (1 - pull),
                mix(1.32, height, pull) - 0.32 * settle,
                0.02,
                0.15 + (stage === 1 ? 0.14 : 0.37) * pull,
            );
        }
        for (let i = 0; i < this.#count; i++) {
            const fresh = i >= this.#existing;
            const rank = i - this.#existing;
            const x = stage === 0 ? 0.86 : (stage === 1 ? 0.06 : -0.36) + 0.85 * (i % 4);
            const z = stage !== 2 ? 0 : fresh ? 0.9 : -0.97;
            const start = 0.45 + 0.13 * rank + (stage === 2 ? 1.01 : 0);
            const arrival = fresh ? ease(t, start, start + 1.66 - 0.115 * rank) : 1;
            const bow = beat(t, stage === 0 ? 2.81 : 3.13, stage === 0 ? 3.18 : 3.47, stage === 0 ? 3.42 : 3.64, 3.92);
            this.#pupil(i, t, x, z, arrival, bow, fresh, 0, 0);
        }
    }

    #pupil(i, t, x, z, arrival, bow, fresh, kick, fall) {
        const walk = 4 * arrival * (1 - arrival);
        const phase = arrival * (5 + (i % 3)) * PI;
        const hop = walk * Math.abs(sin(phase));
        const swing = walk * sin(phase);
        const height = 0.94 + 0.112 * hop - 0.075 * bow - 0.08 * fall;
        const excitement = fresh ? beat(arrival, 0.44, 0.76, 0.89, 1) : 0;
        const ready = this.#stage === 3 ? ease(t, 4.3, 4.86) : ease(t, 3.95, 4.32);
        const salute = !fresh && this.#stage !== 3 ? beat(t, 1, 1.5, 2.69, 3.05) : 0;
        const spread = 0.238 + 0.18 * excitement + 0.16 * fall;
        const guard = 0.35 * ready;
        const size = 0.583 + 0.026 * ((i * 5) % 4) + (this.#stage === 0 ? 0.103 : 0);
        this.#class.add(
            i,
            x + (4.7 + 0.15 * z - x) * (1 - arrival),
            z,
            size,
            fall * 1.51,
            Math.max(0.95 * bow, pulse(t, 1.86 + 0.155 * i, 0.08), ease(fall, 0.68, 0.79)),
            {
                y: height,
                yaw: -2.57 + 0.2 * fall + 0.074 * sin(i * 4),
                nod: -0.29 + 0.12 * ready + 0.1 * bow + 0.25 * fall,
                lean: 0.082 + 0.17 * walk + 0.74 * bow - 0.43 * kick + 0.1 * fall,
                roll: 0.045 * sin(4 * t + i * 1.9),
                hands: [
                    [
                        0.18 + 0.11 * ready - 0.26 * swing,
                        0.037 + guard + 0.11 * walk + 0.77 * excitement + 0.49 * fall,
                        spread,
                    ],
                    [
                        0.18 + 0.14 * ready + 0.26 * swing,
                        0.057 + guard + 0.16 * walk + 0.76 * excitement + 0.62 * salute + 0.48 * fall,
                        -spread - 0.14 * salute,
                    ],
                ],
                feet: [
                    [0.09 + 0.29 * swing, 0.09 - height + 0.22 * walk * Math.max(0, cos(phase)), 0.17],
                    [
                        -0.055 - 0.29 * swing + 0.88 * kick,
                        0.091 - height + 0.21 * walk * Math.max(0, -cos(phase)) + 1.17 * kick + 0.29 * fall,
                        -0.14,
                    ],
                ],
                footPitch: [0, kick * 1.2],
            },
        );
    }
    #finale(t, h, c, b, r) {
        const s = this.#set;
        Object.assign(h, { x: 1.17, y: 0.96, yaw: -2.24 });
        Object.assign(c, { x: -1.29, y: 0.96, yaw: -0.73 });
        openingLesson(s, Math.min(t, 2.4), h, c, b, r);
        if (t < 1.02) return;
        const pull = ease(t, 1.02, 2.83);
        const kick = beat(t, 4.86, 5.23, 5.68, 6.01);
        const coachFall = ease(t, 7.21, 7.75);
        const stagger = pulse(t, 7.35, 0.31);
        const look = ease(t, 8.04, 8.62);
        const shock = ease(t, 7.18, 7.71);
        const eyeBeat = ease(t, 9.1, 9.35);
        const frontRow = 2.3;
        const enter = ease(t, 1.02, 2.28);
        const stride = sin(enter * 4 * PI);
        h.x = mix(1.47, -0.83, enter);
        h.z = frontRow;
        h.y = 0.938 + 0.028 * sin(9 * t) - 0.22 * pulse(t, 7.45, 0.24);
        h.lean = 0.09 - 0.18 * kick + 0.36 * stagger - 0.1 * look;
        h.nod = -0.07 + 0.37 * shock - 0.31 * look;
        h.yaw = -2.49 + 0.92 * look;
        h.headYaw = 0.25 * (1 - look);
        h.roll = 0.28 * eyeBeat;
        h.feet = [1, -1].map((side) => [
            0.27 * stride * side + (side === -1 ? 0.83 * kick : 0),
            0.09 - h.y + 0.15 * Math.max(0, stride * side) + (side === -1 ? 1.13 * kick : 0),
            0.16 * side,
        ]);
        h.footPitch = [0, 1.21 * kick];
        h.knees = undefined;
        h.hands = pair(0.3, 0.36 - 0.39 * shock, 0.25 + 0.103 * stagger);
        b.up = 0;
        b.blink = pulse(t, 8.93, 0.073);
        b.wide = 0.92 * shock;
        if (t > 1.62) {
            const m = beat(t, 3.46, 3.83, 4.21, 4.65);
            c.lean = -0.21 * m - 0.22 * kick - 0.94 * coachFall;
            c.nod = 0.05 - 0.34 * stagger;
            c.y = 0.945 - 0.66 * coachFall;
            c.x = -1.29 - 0.45 * ease(t, 1.62, 2.35) - 0.55 * coachFall;
            c.feet = [
                [0.18 + 0.58 * kick + 0.43 * coachFall, 0.09 - c.y + 1.15 * kick, 0.17],
                [0.42 * coachFall, 0.09 - c.y, -0.12],
            ];
            c.footPitch = [1.29 * kick, 0];
            c.hands = pair(0.27, 0.32 + 0.45 * m + 0.4 * stagger - 0.16 * coachFall, 0.22 + 0.24 * m + 0.19 * stagger);
            r.wide = stagger;
            r.blink = coachFall;
        }
        for (let i = 0; i < this.#count; i++) {
            const row = Math.floor(i / 5),
                col = i % 5;
            const fresh = i >= this.#existing;
            const start = 1.07 + 0.22 * col + 0.32 * row;
            const arrival = fresh ? ease(t, start, start + 2.02 - 0.21 * col) : ease(t, 0.96 + 0.18 * col, 2.69);
            const x = -0.26 + col * 0.776 + row * 0.073;
            const z = -1.86 + row * 1.597;
            const when = 5.48 + (4 - col) * 0.251 + row * 0.205;
            const tumble = ease(t, when, when + 0.385);
            this.#pupil(
                i,
                t,
                x,
                z,
                arrival,
                beat(t, 3.72, 4.07, 4.29, 4.54),
                fresh,
                beat(t, 4.93 + row * 0.03, 5.29 + row * 0.03, 5.72, 6.03) * (1 - tumble),
                tumble,
            );
        }
        const close = ease(t, 8.05, 8.58);
        const focus = ease(t, 3.72, 5.48);
        const recoil = pulse(t, 7.74, 0.105);
        s.frame(
            mix(mix(-1.14, 0.19, pull), h.x, close),
            mix(mix(1.02, 0.93, pull) - 0.055 * recoil, 1.56, close),
            mix(0, frontRow, close),
            mix(mix(2.22, 4.59, pull) - 0.38 * focus, 1.03 - 0.18 * eyeBeat, close),
            -0.05 * (1 - pull),
            mix(0.09 + 0.425 * pull, 0.06, close),
        );
    }
}
