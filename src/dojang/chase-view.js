import * as T from 'three';
import { MOVING_STANDOFF, RACK, MOVING_RISE } from './board-spec.js';

// A three-quarter angle separates the two silhouettes while exposing the face.
const OFFSET = new T.Vector3(-5.25, 6.1, 8.52);
const Y = new T.Vector3(0, 1, 0);
const TURN_RATE = 3.35;
const clamp = T.MathUtils.clamp;
const shortest = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

export class ChaseView {
    #clock;
    #yaw = 0;
    #height;
    #offsetU = 0;
    #offsetV = 0;
    #right = new T.Vector3();
    #up = new T.Vector3();

    reset() {
        this.#clock = undefined;
    }

    // Invert the camera's projected ground axes. Preserve stick magnitude for
    // walking and double-tap dashes, even while the camera is turning.
    movement(command) {
        const { x, z } = command;
        const length = Math.hypot(x, z);
        if (!length || this.#clock === undefined) return command;
        const dx = -this.#up.z * x - this.#right.z * z;
        const dz = this.#up.x * x + this.#right.x * z;
        const scale = length / Math.hypot(dx, dz);
        return { ...command, x: dx * scale, z: dz * scale };
    }
    frame(f, focus, eye, aspect) {
        const b = f.boards;
        const [x, y, z] = f.root;
        const elapsed = f.clock - this.#clock;
        const fresh = this.#clock === undefined || elapsed < 0;
        const dt = fresh ? 0 : Math.min(elapsed, 0.1);
        this.#clock = f.clock;
        // Ignore small side-to-side vibrations. Use the short arc across ±π
        // and limit turn speed if the rack passes very close to the player.
        if (fresh) this.#yaw = b.yaw;
        else {
            const delta = shortest(b.yaw - this.#yaw);
            const steer = Math.sign(delta) * Math.max(0, Math.abs(delta) - 0.14);
            const turn = steer * (1 - Math.exp(-dt * 6.5));
            this.#yaw += clamp(turn, -TURN_RATE * dt, TURN_RATE * dt);
        }
        eye.copy(OFFSET).applyAxisAngle(Y, this.#yaw);
        const right = this.#right.set(eye.z, 0, -eye.x).normalize();
        const up = this.#up.crossVectors(eye, right).normalize();
        const project = (p, axis) => (p.x - x) * axis.x + (p.z - z) * axis.z;
        const spot = stancePoint(b, f.root);
        const u = project(b, right),
            v = project(b, up);
        const goalU = project(spot, right),
            goalV = project(spot, up);
        const stopU = project(b.destination, right),
            stopV = project(b.destination, up);
        const left = Math.min(-0.78, u - 0.49, goalU - 0.48, stopU - 0.49);
        const maxU = Math.max(0.78, u + 0.49, goalU + 0.48, stopU + 0.49);
        const bottom = Math.min(0, v, goalV, stopV) - 0.28;
        const top =
            Math.max((1.9 + y) * up.y, Math.max(v, stopV) + (RACK.y + MOVING_RISE + RACK.height / 2) * up.y) + 0.14;
        const safeTop = Math.min(0.225, 66 / innerHeight);
        const safeBottom = Math.min(0.195, 62 / innerHeight);
        const width = 1 - Math.min(0.34, 236 / innerWidth);
        const desired = Math.max(3.57, (top - bottom) / (1 - safeTop - safeBottom), (maxU - left) / (aspect * width));
        const damp = (from, to, rate) => (fresh ? to : T.MathUtils.damp(from, to, rate, dt));
        const zoom = damp(this.#height ?? desired, desired, desired > this.#height ? 10 : 4);
        // Smooth in player-relative coordinates. Absolute projected positions
        // from different camera angles are not comparable during an orbit.
        const cx = damp(this.#offsetU, (left + maxU) * 0.5, 10);
        const cy = damp(this.#offsetV, (top + bottom + (safeTop - safeBottom) * zoom) * 0.5, 10);
        const height = (this.#height = Math.max(
            zoom,
            ((Math.abs(u - cx) + 0.4) * 2) / aspect,
            (v + b.y * up.y + 0.36 - cy) / (0.5 - safeTop),
            (cy - v + 0.12) / (0.5 - safeBottom),
        ));
        this.#offsetU = cx;
        this.#offsetV = cy;
        focus.set(x, 0, z).addScaledVector(right, cx).addScaledVector(up, cy);
        return height;
    }
}

function symbol(paint) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d');
    g.translate(128, 128);
    paint(g);
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    return texture;
}
// Approach the rack from the current side of the athlete, even after a cross-over.
// At almost coincident positions use the physical board normal instead of amplifying jitter.
export function stancePoint(b, root) {
    const spot = b.travelling ? b.destination : b;
    const dx = spot.x - root[0],
        dz = spot.z - root[2],
        range = Math.hypot(dx, dz);
    const x = range > 0.05 ? dx / range : Math.cos(b.yaw ?? 0);
    const z = range > 0.05 ? dz / range : -Math.sin(b.yaw ?? 0);
    return { x: spot.x - MOVING_STANDOFF * x, z: spot.z - MOVING_STANDOFF * z };
}

function footprint(ready) {
    return symbol((g) => {
        const glow = ready ? '#63ffca' : '#ffca45';
        g.lineCap = 'round';
        g.beginPath();
        g.arc(0, 0, 106, 0, Math.PI * 2);
        g.fillStyle = ready ? '#045642ba' : '#4b301bc9';
        g.fill();
        g.lineWidth = 16;
        g.strokeStyle = '#0b213c';
        g.stroke();
        g.lineWidth = 9;
        g.strokeStyle = glow;
        if (!ready) g.setLineDash([54, 12]);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = ready ? '#effffb' : '#fff3c3';
        for (const side of [-1, 1]) {
            g.save();
            g.translate(side * 17, side * 39);
            g.rotate(0.17 * side);
            g.beginPath();
            g.moveTo(-20, -16);
            g.bezierCurveTo(51, -48, 70, 32, 10, 23);
            g.quadraticCurveTo(0, 21, -20, 16);
            g.closePath();
            g.fill();
            g.beginPath();
            g.ellipse(-40, 0, 14, 16, 0, 0, Math.PI * 2);
            g.fill();
            g.restore();
        }
        g.fillStyle = glow;
        g.beginPath();
        g.moveTo(80, -24);
        g.lineTo(102, 0);
        g.lineTo(80, 24);
        g.lineTo(87, 0);
        g.fill();
    });
}
function arrow(g) {
    g.lineWidth = 40;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(-65, -80);
    g.lineTo(45, 0);
    g.lineTo(-65, 80);
    g.strokeStyle = '#0c293c';
    g.stroke();
    g.lineWidth = 24;
    g.strokeStyle = '#ffe28b';
    g.stroke();
}
function decal(builder, scene, map, size) {
    const m = builder.mesh(
        scene,
        new T.PlaneGeometry(size, size),
        new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    m.userData.groundDecal = true;
    m.renderOrder = 2;
    return m;
}

export class StanceMarker {
    #goal;
    #waiting = footprint(false);
    #ready = footprint(true);
    #arrows;
    #arrival;
    constructor(builder, scene) {
        this.#goal = decal(builder, scene, this.#waiting, 1.03);
        const map = symbol(arrow);
        this.#arrows = Array.from({ length: 3 }, () => decal(builder, scene, map, 0.39));
        this.hide();
    }
    hide() {
        this.#goal.visible = false;
        this.#arrival = undefined;
        for (const m of this.#arrows) m.visible = false;
    }
    paint(b, clock, root, reduced) {
        const spot = b.travelling ? b.destination : b;
        const { x, z } = stancePoint(b, root);
        const dx = x - root[0],
            dz = z - root[2],
            distance = Math.hypot(dx, dz);
        const close = distance <= 0.22;
        // Point down the route immediately. Let the camera reveal a distant
        // landing pad before it lights up at the edge of a portrait display.
        if (b.travelling) this.#arrival ??= clock;
        else this.#arrival = undefined;
        const age = b.travelling ? clock - this.#arrival : Infinity;
        this.#goal.visible = age >= 0.12;
        this.#goal.material.opacity = reduced ? 1 : T.MathUtils.smoothstep(age, 0.12, 0.21);
        this.#goal.position.set(x, 0.032, z);
        this.#goal.rotation.z = -Math.atan2(spot.z - z, spot.x - x);
        this.#goal.material.map = close ? this.#ready : this.#waiting;
        const pulse = reduced || close ? 0 : Math.sin(clock * 7) * 0.035;
        this.#goal.scale.setScalar(1 + pulse);
        const n = Math.min(this.#arrows.length, Math.max(0, Math.floor((distance - 0.7) / 0.38)));
        for (let i = 0; i < this.#arrows.length; i++) {
            const m = this.#arrows[i];
            m.visible = i < n;
            if (!m.visible) continue;
            const t = (i + 1) / (n + 1);
            m.position.set(root[0] + dx * t, 0.029, root[2] + dz * t);
            m.rotation.z = -Math.atan2(dz, dx);
            m.material.opacity = reduced ? 1 : 0.84 + 0.16 * Math.cos(clock * 8 - i * 1.35);
        }
    }
}
