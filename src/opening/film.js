import { FilmSet } from './set.js';

const pi = Math.PI,
    sin = Math.sin,
    cos = Math.cos;
const clamp = (x) => Math.max(0, Math.min(1, x));
function ease(x, a, b) {
    const u = clamp((x - a) / (b - a));
    return u * u * (3 - 2 * u);
}
const mix = (a, b, u) => a + (b - a) * u;
const pulse = (x, c, w) => 1 - ease(Math.abs(x - c), 0, w);
const pair = (x, y, z) => [
    [x, y, z],
    [x, y, -z],
];
const front = -pi / 2;
export const DURATION = 22;

export class OpeningFilm {
    #set;
    constructor(canvas) {
        this.#set = new FilmSet(canvas);
    }
    get statistics() {
        return this.#set.statistics;
    }
    dispose() {
        this.#set.dispose();
    }
    warm() {
        for (const t of [11.3, 10.4, 9.29, 6.43, 19, 16.6, 0]) this.paint(t);
    }
    paint(t) {
        const s = this.#set;
        const lamp = ease(t, 13.74, 14.1);
        s.grade(t, lamp);
        s.sun.intensity = 2.6 + lamp * 1.2;
        s.sky.intensity = 1.15 + lamp * 0.35;
        s.spot.intensity = lamp * 16 * (1 - ease(t, 16.8, 17.35));
        s.gate.visible = s.sill.visible = t >= 17.25;
        s.roll.visible = s.strip.visible = t >= 7.42 && t < 17.25;
        s.pig.visible = t >= 4.2 && t < 7.42;
        s.dust.visible = false;
        s.pin.visible = t >= 15.51;
        s.tv.visible = t < 17.25;
        s.tvAt(t - 8.75);
        s.pin.position.x = 0.212 + 0.193 * (1 - ease(t, 15.58, 15.81));
        s.pin.scale.setScalar(0.63 + 0.063 * pulse(t, 15.84, 0.08));
        s.bindBand(t, ease(t, 14.73, 14.93));
        const hero = { x: 1.17, y: 0.96, yaw: -2.24 },
            coach = { x: -1.29, y: 0.96, yaw: -0.73 };
        const blue = {
                blink: pulse(t, 2.88, 0.07) + pulse(t, 5.5, 0.07) + pulse(t, 12.55, 0.07) + pulse(t, 19.78, 0.075),
            },
            red = {};
        if (t < 4.2) this.#lesson(t, hero, coach, blue, red);
        else if (t < 7.42) this.#bank(t, hero, coach, blue, red);
        else if (t < 14.68) this.#idea(t, hero, coach, blue, red);
        else if (t < 17.25) this.#suit(t, hero, coach, blue);
        else this.#exit(t - 17.25, hero, coach, blue);
        s.hero.pose(hero);
        s.coach.pose(coach);
        s.draw(t, blue, red);
    }

    #lesson(t, h, c, b, r) {
        const s = this.#set;
        h.x = 1.47;
        const raise = ease(t, 0.16, 0.48) - ease(t, 1.16, 1.6);
        const kick = ease(t, 0.48, 0.63) - ease(t, 1, 1.27);
        const slump = ease(t, 3.58, 4.09);
        c.yaw = -0.36;
        c.lean = -0.36 * kick + 0.28 * slump + 0.12 * pulse(t, 0.12, 0.11);
        c.nod = 0.05 + 0.31 * slump;
        c.y = 0.947 - 0.07 * slump - 0.065 * pulse(t, 0.12, 0.12);
        c.feet = [
            [0.17 + 0.11 * raise + 0.54 * kick, 0.09 - c.y + raise * 0.88 + kick * 0.29, 0.17],
            [0, 0.09 - c.y, -0.12],
        ];
        c.footPitch = [kick * 1.37, 0];
        c.hands = [
            [0.27, 0.34 - 0.46 * slump, 0.24],
            [0.3, 0.47 - 0.57 * slump, -0.22],
        ];
        c.headYaw = -0.55 * slump;
        r.blink = 0.94 * pulse(t, 0.53, 0.2) + 0.9 * slump;
        const clapping = ease(t, 1.78, 2.14) - ease(t, 3.14, 3.4);
        const clap = (1 - cos((t - 2.25) * pi * 6)) * 0.5;
        h.y = 0.217 + 0.025 * clap * clapping;
        h.feet = [
            [0.34, -0.11, -0.14],
            [0.46, -0.11, 0.17],
        ];
        h.knees = [
            [0.16, 0.1, 0.92],
            [0.16, 0.1, -0.92],
        ];
        h.lean = 0.12;
        h.hands = pair(0.38, 0.03 + clapping * (0.31 + 0.03 * clap), 0.245 + clapping * (0.16 * clap - 0.158));
        h.nod = -0.51 + 0.065 * clap * clapping;
        h.roll = 0.14 * ease(t, 3, 3.35);
        b.up = 0.55;
        if (t < 2.48) {
            const pull = ease(t, 1.02, 2.45);
            s.frame(mix(-1.14, 0, pull), mix(1.02, 1.11, pull), 0, mix(2.22, 4.61, pull), -0.05, 0.09 + pull * 0.17);
        } else if (t < 3.43) s.frame(1.35, 0.63, 0, 1.42 - 0.1 * ease(t, 2.48, 3.36), -0.16, 0.19);
        else s.frame(-1.15, 1.46, 0, 1.08, 0.33, 0.04);
    }

    #bank(t, h, c, b, r) {
        const s = this.#set;
        c.yaw = -1.04;
        const flip = ease(t, 4.47, 4.86);
        const shake =
            sin((t - 4.88) * 29) *
            (0.067 * pulse(t, 5.12, 0.25) + 0.096 * pulse(t, 5.78, 0.27) + 0.129 * pulse(t, 6.23, 0.24));
        const drop = ease(t, 6.26, 6.88);
        const level = 0.32 + shake - 0.054 * drop;
        c.hands = pair(0.405, level, 0.232);
        c.nod = 0.29 + 0.23 * drop - 0.065 * shake;
        c.lean = 0.05 + 0.07 * drop;
        c.headYaw = -0.2;
        r.up = -0.7;
        r.wide = drop;
        r.blink = pulse(t, 5.42, 0.08);
        const pig = s.pig;
        pig.position.set(c.x + 0.405 * cos(c.yaw), c.y + level, 0.405 * -sin(c.yaw));
        pig.rotation.set(0, -0.69, flip * pi + shake * 0.8, 'ZXY');
        s.dustPuff(t - 6.23, pig.position);
        h.x = -0.32;
        h.yaw = -2.18;
        h.nod = 0.2 + 0.26 * drop;
        h.lean = 0.09 + 0.09 * drop;
        h.roll = 0.24 * drop;
        b.up = -0.66;
        b.wide = drop;
        if (t < 5.38) s.frame(-1.066, 1.341, 0.1, 0.955 - 0.11 * flip, -0.21, 0.075);
        else if (t < 6.76)
            s.frame(-1.05, 1.2 - 0.14 * drop, 0.25, 0.69 + 0.044 * sin(34 * t) * Math.abs(shake), 0.08, 0.03);
        else s.frame(-0.78, 1.4, 0, 1.12, 0, 0.09);
    }

    #idea(t, h, c, b, r) {
        const s = this.#set;
        const pack = ease(t, 7.45, 8.74);
        const rise = ease(t, 8.58, 9.36);
        s.roll.position.x = -0.86 + pack * 1.36;
        s.roll.rotation.z = -pack * 7;
        s.strip.scale.x = 1.5 - 1.36 * pack;
        s.strip.position.x = (s.roll.position.x + 0.64) / 2;
        c.x = s.roll.position.x - 0.52;
        c.z = 0.64;
        c.y = 0.57 + rise * 0.35;
        c.lean = 1.05 - rise * 0.92;
        c.yaw = -0.05 - rise * 0.65;
        c.nod = 0.27;
        c.hands = pair(0.51, 0.57 - c.y - 0.24 + 0.55 * rise, 0.24);
        c.headYaw = -0.16;
        c.feet = [1, -1].map((side) => [
            side * 0.22 * cos(pack * 2 * pi),
            0.092 - c.y + 0.15 * Math.max(0, side * sin(pack * 2 * pi)),
            side * 0.18,
        ]);
        r.blink = pulse(t, 8.65, 0.075);
        h.yaw = -2.48;
        h.nod = 0.17;
        h.y = 0.92;
        h.lean = 0.1;
        const notice = ease(t, 8.58, 8.88);
        h.headYaw = -notice * 0.56;
        b.gaze = 0.75 * notice;
        if (t < 8.78) {
            s.frame(-0.51 + 0.74 * pack, 0.955, 0.48, 2.24, 0.055, 0.24);
        } else if (t < 12.35) {
            const push = ease(t, 8.78, 9.11);
            s.frame(mix(-2, -2.54, push), mix(1.2, 1.014, push), -1.7, mix(2.25, 1.06, push), 0.18, 0.023);
        } else {
            const look = ease(t, 12.85, 13.04) - ease(t, 13.41, 13.53) + ease(t, 13.74, 13.91);
            const light = ease(t, 13.8, 14.17);
            h.yaw = -1.72;
            h.roll = -0.11 + 0.24 * look;
            h.lean = 0.05 - 0.16 * light;
            h.y = 0.96 - 0.04 * pulse(t, 13.91, 0.13);
            h.hands = pair(0.2, -0.07 + light * 0.47, 0.23);
            b.gaze = 0.88 - look * 1.72;
            b.up = look * 0.46;
            b.wide = light;
            c.x = -1.31;
            h.nod = 0.08 - 0.32 * look + 0.18 * light;
            h.headYaw = -0.69 + look * 1.45 - 0.55 * light;
            h.roll *= 1 - light;
            if (t >= 13.04 && t < 13.42) s.frame(1.55, 2.27, -3.56, 1.31 - 0.16 * ease(t, 13.04, 13.38), -0.36, 0.035);
            else s.frame(1.2, 1.59, 0, 0.81 + 0.37 * light, 0, 0.04);
        }
    }

    #suit(t, h, c, b) {
        const s = this.#set;
        c.x = -2;
        h.x = 1.15;
        h.yaw = front;
        h.y = 0.948;
        const tie = ease(t, 14.73, 14.93) - ease(t, 15.22, 15.5);
        h.nod = 0.28 - 0.19 * tie;
        if (t < 15.51) {
            h.hands = pair(-0.02, 0.678, 0.231 + tie * 0.22);
            h.elbows = [
                [0, 0, 1],
                [0, 0, -1],
            ];
            b.blink = tie * 0.37;
            s.frame(h.x, 1.55, 0, 0.84 - 0.094 * tie, 0, 0.045);
        } else if (t < 16.35) {
            const tug = pulse(t, 15.91, 0.22);
            const press = ease(t, 15.58, 15.83);
            h.hands = pair(0.424 - 0.18 * press, 0.235 - 0.206 * ease(t, 15.75, 15.95), 0.108 + tug * 0.268);
            h.lean = 0.06 * (1 - tug);
            s.frame(h.x, 1.069, 0, 0.77 + 0.108 * tug, 0.11, 0.03);
        } else {
            const lock = ease(t, 16.4, 16.58) - ease(t, 16.78, 17.13);
            h.hands = pair(0.35, 0.322, 0.409 - 0.323 * lock);
            h.nod = 0.055 + 0.16 * lock;
            h.lean = 0.14 * lock;
            s.frame(h.x, 1.39, 0, 1.14 - 0.16 * lock + 0.12 * ease(t, 16.81, 17.2), 0, 0.08);
        }
    }

    #exit(t, h, c, b) {
        const s = this.#set;
        c.x = -2.3;
        c.lean = 0.12;
        c.nod = 0.12;
        c.hands = [
            [0.3, 0.52, 0.23],
            [0.14, 0.12, -0.15],
        ];
        h.yaw = -0.145;
        const trip = 1.16;
        const fall = clamp((t - trip) / 0.52);
        const lift = ease(t, 2.28, 2.96);
        const away = ease(t, 3.28, 3.67);
        const run = t < trip || t >= 3.28;
        const stride = t < trip ? t * 12.56 : (t - 3.28) * 17.6;
        h.x = t < trip ? -1.62 + 2.44 * t : 1.21 + fall * 0.77 + lift * 0.28 + Math.max(0, t - 3.28) * 2.98 * away;
        h.z = 0.18;
        if (run) {
            const bounce = Math.abs(sin(stride));
            h.y = 0.891 + 0.082 * bounce;
            h.lean = 0.28;
            h.nod = -0.22;
            h.feet = [1, -1].map((side) => [
                0.335 * side * sin(stride),
                0.093 - h.y + 0.32 * Math.max(0, side * cos(stride)),
                side * 0.139,
            ]);
            h.footPitch = [-0.38 * Math.max(0, cos(stride)), -0.38 * Math.max(0, -cos(stride))];
            if (t > 0.96 && t < trip) {
                const snag = ease(t, 0.96, 1.065);
                h.feet[0] = [mix(h.feet[0][0], 0.926 - h.x, snag), mix(h.feet[0][1], 0.105 - h.y, snag), 0.14];
                h.footPitch[0] *= 1 - snag;
            }
            h.hands = [1, -1].map((side) => [
                0.12 - side * 0.31 * sin(stride),
                0.29 - 0.15 * side * sin(stride),
                side * 0.23,
            ]);
        } else {
            const down = ease(fall, 0, 1);
            const slide = sin(fall * pi);
            const up = ease(t, 1.91, 2.23);
            const recovery = pulse(t, 2.59, 0.35);
            h.y = 0.921 - 0.689 * fall * fall + 0.714 * lift + 0.058 * pulse(t, 1.79, 0.098);
            h.lean = 0.27 + 1.145 * down - 1.36 * lift - 0.14 * up * (1 - lift);
            h.nod = -0.19 + 0.16 * down - 0.48 * up + 0.42 * lift;
            h.headYaw = -1.18 * up + 0.93 * lift;
            h.roll = 0.19 * up;
            h.feet = [1, -1].map((side) => [
                mix(mix(-0.274 * side, -0.83, down), 0.12 * side, lift),
                0.102 - h.y + 0.28 * slide + 0.12 * (1 - down) * (side < 0 ? 1 : 0),
                side * (0.142 + 0.05 * down),
            ]);
            h.footPitch = [1, -1].map((side) => -0.21 * down * (1 - lift) + side * slide * 0.27);
            h.hands = [1, -1].map((side) => [
                mix(0.3 + 0.12 * down, 0.211, lift),
                mix(0.29 + 0.19 * slide, 0.122 - h.y, down) * (1 - lift) + 0.23 * lift + 0.22 * recovery,
                side * 0.265,
            ]);
            b.wide = slide + up * (1 - lift);
            b.blink = pulse(t, 1.71, 0.16) + pulse(t, 2.8, 0.08);
            b.gaze = 0.54 * up;
        }
        const follow = ease(t, 0.55, 1.9);
        const settle = ease(t, 2.31, 3.21);
        const thump = pulse(t, 1.7, 0.095);
        if (t >= 0.94 && t < 1.28) s.frame(0.977, 0.311, 0.24, 0.94, 0.12, 0.045);
        else if (t < 1.92)
            s.frame(0.28 + 1.06 * follow, 1.05 - 0.25 * follow - 0.065 * thump, 0, 3.15 - 0.36 * follow, -0.16, 0.17);
        else if (t < 2.42) s.frame(2.55, 0.416, 0.17, 1.03, 0.33, 0.102);
        else s.frame(2.42 + 0.4 * settle, 0.94, 0, 2.59, 0.05, 0.14);
    }
}
