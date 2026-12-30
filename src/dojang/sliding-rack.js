import * as T from 'three';
import { MOVING_RISE, RACK } from './board-spec.js';
import { StanceMarker } from './chase-view.js';

const INK = 0x132540;
const TIDE = 0x076875;
const ENAMEL = 0xd9392b;
const SLEEVE_TOP = RACK.y - MOVING_RISE - RACK.height / 2 - 0.09;

// The caster carriage follows the physical front face in both ground axes.
// Its brass piston carries the fork independently of the wheels.
export class SlidingRack {
    #marker;
    #wheels = [];
    #trim;
    #dolly = new T.Group();
    #fork = new T.Group();
    #piston;
    #arrow = new T.Group();
    #wake = new T.Group();
    #lastX;
    #lastY;
    #lastZ;
    #lastClock;

    constructor(scene, builder) {
        const gold = new T.MeshBasicMaterial({ color: 0xffc144 });
        const shine = new T.MeshBasicMaterial({ color: 0xfff6ac });
        const aqua = new T.MeshBasicMaterial({ color: 0x76ffdb });
        const dolly = this.#dolly,
            fork = this.#fork;
        this.#marker = new StanceMarker(builder, scene);
        scene.add(dolly, fork, this.#arrow, this.#wake);
        const shadow = builder.disc(
            dolly,
            0.35,
            0.35,
            0.003,
            24,
            new T.MeshBasicMaterial({ color: 0x0b193b, opacity: 0.4, transparent: true }),
            0,
            0.018,
            0,
        );
        shadow.scale.set(0.88, 1, 1.12);
        this.#trim = new T.MeshBasicMaterial({ color: 0x76ffdb });
        for (const sign of [-1, 1]) {
            const z = sign * 0.22;
            for (const side of [-1, 1]) {
                const wheel = builder.ball(dolly, 0.082, INK, side * 0.134, 0.086, z);
                this.#wheels.push(wheel);
                builder.disc(dolly, 0.082, 0.082, 0.036, 10, TIDE, side * 0.134, 0.127, z);
            }
            builder.box(dolly, 0.404, 0.052, 0.058, ENAMEL, 0, 0.157, sign * 0.291);
        }
        builder.box(dolly, 0.393, 0.088, 0.536, INK, 0, 0.166, 0);
        builder.box(dolly, 0.406, 0.022, 0.555, this.#trim, 0, 0.193, 0);
        builder.box(dolly, 0.33, 0.045, 0.473, TIDE, 0, 0.219, 0);
        builder.box(dolly, 0.195, 0.034, 0.201, gold, 0, 0.251, 0);
        builder.box(dolly, 0.135, SLEEVE_TOP - 0.2, 0.14, TIDE, 0, (SLEEVE_TOP + 0.2) / 2, 0);
        builder.box(dolly, 0.165, 0.06, 0.17, INK, 0, SLEEVE_TOP - 0.023, 0);
        builder.box(dolly, 0.171, 0.013, 0.176, aqua, 0, SLEEVE_TOP - 0.032, 0);
        this.#piston = builder.box(dolly, 0.081, 1, 0.088, gold);
        builder.box(fork, 0.172, 0.079, RACK.width + 0.1, INK, 0, -0.04, 0);
        builder.box(fork, 0.016, 0.017, RACK.width + 0.05, aqua, -0.089, -0.04, 0);
        for (const sign of [-1, 1]) {
            const z = sign * (RACK.width / 2 + 0.027);
            builder.box(fork, 0.175, 0.124, 0.056, ENAMEL, 0, 0.017, z);
            builder.box(fork, 0.186, 0.022, 0.064, gold, 0, 0.067, z);
        }
        // A chevron and two thinning ribbons are oriented by the
        // observed displacement. They never reveal a future collision point.
        for (const side of [-1, 1]) {
            builder.box(this.#arrow, 0.022, 0.159, 0.046, INK, 0, 0, 0.052 * side).rotation.x = -side * 0.91;
            builder.box(this.#arrow, 0.024, 0.134, 0.025, shine, -0.012, 0, 0.052 * side).rotation.x = -side * 0.91;
        }
        builder.box(this.#wake, 0.013, 0.21, 0.016, aqua, 0, -0.105, -0.105);
        builder.box(this.#wake, 0.013, 0.13, 0.018, shine, 0, -0.065, 0.095);
        builder.box(this.#wake, 0.013, 0.055, 0.013, aqua, 0, -0.27, -0.105);
        this.hide();
    }

    hide() {
        this.#marker.hide();
        this.#dolly.visible = this.#fork.visible = this.#arrow.visible = this.#wake.visible = false;
        this.#lastClock = undefined;
    }

    paint(b, clock, midpoint, reduced, playerRoot) {
        const { x, y, z, width, height } = b;
        const baseY = y - height * 0.5;
        this.#dolly.visible = this.#fork.visible = true;
        this.#marker.paint(b, clock, playerRoot, reduced);
        this.#trim.color.setHex(b.travelling ? 0xffc144 : 0x76ffdb);
        this.#dolly.position.set(midpoint, 0, z);
        const bottom = SLEEVE_TOP - 0.01;
        this.#piston.scale.y = baseY - bottom;
        this.#piston.position.y = (bottom + baseY) * 0.5;
        this.#fork.position.set(midpoint, baseY, z);
        if (this.#lastClock === clock) return;
        const dt = clock - this.#lastClock;
        const dx = x - this.#lastX,
            dy = y - this.#lastY,
            dz = z - this.#lastZ;
        this.#lastX = x;
        this.#lastY = y;
        this.#lastZ = z;
        this.#lastClock = clock;
        const length = Math.hypot(dy, dz);
        if (dt > 0 && dt < 0.16)
            for (const wheel of this.#wheels) {
                wheel.rotation.x += dz / 0.082;
                wheel.rotation.z -= dx / 0.082;
            }
        const visible = b.ready && !b.travelling && dt > 0 && dt < 0.16 && length / dt > 0.08;
        this.#arrow.visible = visible;
        this.#wake.visible = visible && !reduced;
        if (!visible) return;
        const up = dy / length,
            across = dz / length;
        const edge = 0.5 / Math.max(Math.abs(up) / height, Math.abs(across) / width);
        const angle = Math.atan2(dz, dy);
        this.#wake.rotation.x = this.#arrow.rotation.x = angle;
        // The lower edge has a moving shoe. Leave space for the pointer below it.
        const lead = edge + 0.135 + 0.08 * Math.max(0, -up);
        this.#arrow.position.set(x - 0.055, y + lead * up, z + lead * across);
        this.#wake.position.set(x - 0.02, y - edge * up, z - edge * across);
        const strength = Math.min(1, length / dt);
        this.#wake.scale.y = 0.22 + 0.78 * strength;
    }
}
