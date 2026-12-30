import * as T from 'three';
import { MOVING_STANDOFF, RACK, MOVING_RISE } from './board-spec.js';

// Derive screen limits from the same orthographic sight line as the tap ray.
const EYE = new T.Vector3(-4.9, 6.1, 8.72);
const RIGHT = new T.Vector3(EYE.z, 0, -EYE.x).normalize();
const UP = EYE.clone().cross(RIGHT).normalize();
const horizontal = (x, z) => x * RIGHT.x + z * RIGHT.z;
const vertical = (x, z) => x * UP.x + z * UP.z;

// Undo the projected ground basis [RIGHT.x RIGHT.z; -UP.x -UP.z].
// Its positive determinant cancels when restoring the requested stick length.
export function chaseMovement(command) {
    const { x, z } = command;
    const length = Math.hypot(x, z);
    if (!length) return command;
    const dx = -UP.z * x - RIGHT.z * z;
    const dz = UP.x * x + RIGHT.x * z;
    const scale = length / Math.hypot(dx, dz);
    return { ...command, x: dx * scale, z: dz * scale };
}

export class ChaseView {
    #clock;
    #u;
    #v;
    #height;
    reset() {
        this.#clock = undefined;
    }
    frame(f, focus, eye, aspect) {
        const b = f.boards;
        const [x, y, z] = f.root;
        eye.copy(EYE);
        const stop = b.destination;
        const u = horizontal(x, z),
            v = vertical(x, z);
        const a = horizontal(stop.x, stop.z),
            h = vertical(stop.x, stop.z);
        const rackU = horizontal(b.x, b.z),
            rackV = vertical(b.x, b.z);
        const stanceU = a - MOVING_STANDOFF * RIGHT.x,
            stanceV = h - MOVING_STANDOFF * UP.x;
        // Account for the entire incoming stack and the two floor markers.
        // During travel the camera starts framing the destination before arrival.
        const left = Math.min(u - 0.81, rackU - 0.48, stanceU - 0.66);
        const right = Math.max(u + 0.81, rackU + 0.58, a + 0.58);
        const bottom = Math.min(v, rackV, stanceV) - 0.25;
        const top =
            Math.max(v + (1.84 + y) * UP.y, Math.max(h, rackV) + (RACK.y + MOVING_RISE + RACK.height / 2) * UP.y) +
            0.12;
        const safeTop = Math.min(0.225, 65 / innerHeight);
        const safeBottom = Math.min(0.195, 62 / innerHeight);
        const width = 1 - Math.min(0.34, 236 / innerWidth);
        const height = Math.max(3.57, (top - bottom) / (1 - safeTop - safeBottom), (right - left) / (aspect * width));
        const cx = (left + right) / 2,
            cy = (top + bottom + (safeTop - safeBottom) * height) / 2;
        const elapsed = f.clock - this.#clock;
        const move = elapsed >= 0 && elapsed < 0.35 ? 1 - Math.exp(-elapsed * 7) : 1;
        const zoom = elapsed >= 0 && elapsed < 0.35 ? 1 - Math.exp(-elapsed * (height > this.#height ? 9 : 4)) : 1;
        this.#clock = f.clock;
        this.#height = T.MathUtils.lerp(this.#height ?? height, height, zoom);
        this.#u = T.MathUtils.lerp(this.#u ?? cx, cx, move);
        this.#v = T.MathUtils.lerp(this.#v ?? cy, cy, move);
        focus.copy(RIGHT).multiplyScalar(this.#u).addScaledVector(UP, this.#v);
        return this.#height;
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
        const x = spot.x - MOVING_STANDOFF,
            z = spot.z;
        const dx = x - root[0],
            dz = z - root[2],
            distance = Math.hypot(dx, dz);
        const close = Math.abs(dx) <= 0.22 && Math.abs(dz) <= 0.32;
        // Point down the route immediately. Let the camera reveal a distant
        // landing pad before it lights up at the edge of a portrait display.
        if (b.travelling) this.#arrival ??= clock;
        else this.#arrival = undefined;
        const age = b.travelling ? clock - this.#arrival : Infinity;
        this.#goal.visible = age >= 0.12;
        this.#goal.material.opacity = reduced ? 1 : T.MathUtils.smoothstep(age, 0.12, 0.21);
        this.#goal.position.set(x, 0.032, z);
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
