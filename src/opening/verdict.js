import { MathUtils } from 'three';
import { FilmProps } from './props.js';

const ease = MathUtils.smoothstep;
const front = -Math.PI / 2;
const pulse = (t, center, width) => 1 - ease(Math.abs(t - center), 0, width);

// The same lens is a prize for the winner and an embarrassment for the loser.
export class VerdictCut {
    #set;
    #winner;
    #camera;
    #flower;
    constructor(set, winner) {
        this.#set = set;
        this.#winner = winner;
        this.#camera = FilmProps.camera();
        this.#flower = FilmProps.badge();
        set.world.add(this.#camera, this.#flower);
    }
    hide() {
        this.#camera.visible = this.#flower.visible = false;
    }
    paint(t) {
        const s = this.#set;
        const draw = this.#winner === 'draw',
            won = this.#winner === 'player';
        const h = { x: -0.64, y: 0.94, yaw: -0.72 },
            r = { x: 0.64, y: 0.94, yaw: -2.42 };
        const blue = {},
            red = {};
        this.hide();
        if (draw) {
            const raise = ease(t, 0.07, 0.43) - ease(t, 1.24, 1.55);
            const glance = ease(t, 0.61, 0.78);
            const bow = ease(t, 1.55, 1.94) - ease(t, 2.12, 2.5);
            const bump = pulse(t, 2.02, 0.17);
            for (const [role, face, side] of [
                [h, blue, 1],
                [r, red, -1],
            ]) {
                role.yaw = front + side * (0.24 + 1.21 * bow);
                role.x = -side * (0.54 - 0.022 * bow);
                role.headYaw = side * (0.73 * glance - 0.68 * bow);
                role.lean = 0.57 * bow;
                role.nod = 0.16 * bow - 0.23 * bump;
                role.hands = [1, -1].map((dir) => [0.16, -0.07 + 0.96 * raise, dir * (0.23 + 0.25 * raise)]);
                face.wide = glance;
                face.blink = bump;
            }
            s.frame(0, 1.18, 0, 2.3 - 0.64 * glance, 0, 0.08);
        } else if (t < 1.67) {
            const victor = won ? h : r,
                loser = won ? r : h;
            const celebrate = ease(t, 0.16, 0.53);
            const breathe = Math.sin(9 * t);
            victor.yaw = front + (won ? 0.33 : -0.33);
            victor.y = 0.948 + 0.016 * breathe;
            victor.nod = 0.25 - 0.32 * celebrate;
            victor.hands = [1, -1].map((dir) => [
                0.17,
                0.12 + 0.74 * celebrate + 0.04 * breathe,
                dir * (0.26 + 0.21 * celebrate),
            ]);
            loser.y = 0.21;
            loser.lean = 0.19 + 0.13 * celebrate;
            loser.nod = 0.32 + 0.13 * celebrate;
            loser.feet = [
                [0.79, -0.11, 0.23],
                [0.73, -0.11, -0.27],
            ];
            loser.hands = [
                [0.12, -0.08, 0.35],
                [0.12, -0.08, -0.35],
            ];
            const notice = ease(t, 1.03, 1.34);
            h.headYaw = (front - h.yaw) * notice;
            h.nod *= 1 - notice;
            blue.wide = notice;
            red.blink = won ? 0.8 : 0.13;
            const cam = this.#camera;
            cam.visible = true;
            cam.position.set(-2.51 + 1.25 * ease(t, 0.7, 1.18), 1.46, 1.54);
            cam.rotation.y = 2.7;
            cam.rotation.x = won ? 0 : -0.49 * notice;
            s.frame(-0.23 * notice, 1, 0, 2.48 - 0.22 * notice, 0.12, 0.12);
        } else {
            s.glass.uniforms.live.value = 1;
            const u = t - 1.67;
            h.yaw = front;
            r.x = 2.5;
            h.x = 0;
            if (won) {
                const grab = ease(u, 0.28, 0.57);
                const lift = ease(u, 0.62, 1.05);
                const bounce = pulse(u, 1.09, 0.21);
                const present = ease(u, 1.28, 1.74);
                h.nod = 0.48 * pulse(u, 0.46, 0.36) - 0.08 * lift;
                h.lean = 0.1 * grab - 0.15 * lift;
                h.roll = 0.17 * lift;
                h.hands = [1, -1].map((side) => [
                    0.19 + grab * 0.143 + 0.15 * present,
                    0.49 - 0.26 * grab + 0.4 * lift + 0.039 * bounce,
                    side * (0.36 - 0.24 * grab + 0.15 * lift),
                ]);
                s.pin.visible = u < 0.62;
                const badge = this.#flower;
                badge.visible = !s.pin.visible;
                badge.position.set(0, h.y + 0.239 + 0.397 * lift + 0.039 * bounce, 0.328 + 0.19 * present);
                badge.scale.setScalar(0.63 + 0.48 * lift + 0.18 * present);
                badge.rotation.z = bounce * 0.115;
                blue.wide = 0.7 * lift;
                blue.blink = pulse(u, 0.55, 0.07);
                s.frame(0, 1.37 + 0.19 * lift, 0, 1.48 - 0.55 * present, 0, 0.015);
            } else {
                // His eyes give him away before the gloves hide the club emblem.
                const cover = ease(u, 0.52, 0.69);
                h.y = 0.23;
                h.lean = 0.1;
                h.nod = 0.56 * pulse(u, 0.41, 0.21);
                h.roll = 0.15 * cover;
                h.feet = [
                    [0.78, -0.14, 0.21],
                    [0.75, -0.14, -0.26],
                ];
                h.hands = [1, -1].map((side) => [
                    0.14 + 0.23 * cover,
                    -0.09 + 0.316 * cover,
                    side * (0.36 - 0.297 * cover),
                ]);
                blue.gaze = -0.86 * pulse(u, 0.94, 0.15) + 0.95 * pulse(u, 1.22, 0.18);
                blue.wide = ease(u, 0.02, 0.19);
                blue.blink = pulse(u, 1.48, 0.076);
                s.frame(0, 0.64, 0.03, 1.22 - 0.28 * ease(u, 0.76, 1.77), 0, 0.055);
            }
        }
        s.hero.pose(h);
        s.coach.pose(r);
        s.draw(t, blue, red);
    }
}
