import { SlidingRack } from './sliding-rack.js';
import { BOARD_LIMIT as LIMIT } from './board-spec.js';
import * as T from 'three';
import { fractureTime } from './board-effects.js';

const GOLD = 0xffbd31;
const INK = 0x132540;
const VERMILION = 0xda4428;
const TEAL = 0x046875;
const IVORY = 0xfffae0;
const clamp01 = (n) => Math.max(0, Math.min(1, n));
const ease = (n) => 1 - (1 - clamp01(n)) ** 3;
const TIMBER = [0xffffff, 0xedcead, 0xffffff, 0xdca98e].map((tint) => new T.Color(tint));

// The two halves interlock. Rotating the same template around X produces the
// complementary cut, so a fresh stack has no visible cracks.
function pine() {
    const vertices = [],
        colors = [],
        indices = [],
        faces = [];
    const swatch = new T.Color();
    let veneers = false;
    function quad(hex, a, b, c, d) {
        const index = vertices.length / 3;
        swatch.setHex(hex);
        for (const v of [a, b, c, d]) {
            vertices.push(...v);
            colors.push(swatch.r, swatch.g, swatch.b);
        }
        indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
        faces.push({ index, tones: TIMBER.map((tint) => swatch.clone().multiply(tint).getStyle()), seam: !veneers });
    }
    const edge = [-0.01, 0.044, -0.038, 0.008, -0.042, 0.066, 0, -0.066, 0.042, -0.008, 0.038, -0.044, 0.01];
    for (let i = 0; i < edge.length - 1; i++) {
        const z = i / (edge.length - 1) - 0.5,
            r = (i + 1) / (edge.length - 1) - 0.5;
        const h = edge[i] - 0.25,
            k = edge[i + 1] - 0.25;
        quad(0xeeb574, [-0.5, h, z], [-0.5, k, r], [-0.5, 0.25, r], [-0.5, 0.25, z]);
        quad(0xbc6c32, [0.5, k, r], [0.5, h, z], [0.5, 0.25, z], [0.5, 0.25, r]);
        quad(i % 2 ? 0xffdd9a : 0xf49d43, [-0.5, h, z], [0.5, h, z], [0.5, k, r], [-0.5, k, r]);
    }
    veneers = true;
    quad(0xffda8c, [-0.5, 0.25, -0.5], [-0.5, 0.25, 0.5], [0.5, 0.25, 0.5], [0.5, 0.25, -0.5]);
    quad(0x934717, [-0.5, -0.24, 0.5], [0.5, -0.24, 0.5], [0.5, 0.25, 0.5], [-0.5, 0.25, 0.5]);
    quad(0x934717, [0.5, -0.26, -0.5], [-0.5, -0.26, -0.5], [-0.5, 0.25, -0.5], [0.5, 0.25, -0.5]);
    for (const sign of [-1, 1]) {
        const z = sign * 0.501;
        const a = -0.5 * sign,
            b = 0.32 * sign;
        quad(0xcf7e37, [a, -0.25, z], [b, -0.25, z], [b, 0.247, z], [a, 0.247, z]);
        quad(
            0xffcc75,
            [a, -0.25, z + sign * 0.001],
            [a + sign * 0.22, -0.25, z + sign * 0.001],
            [a + sign * 0.22, 0.247, z + sign * 0.001],
            [a, 0.247, z + sign * 0.001],
        );
    }
    // A few long tapered strokes are still readable at phone scale.
    for (let i = 0; i < 7; i++) {
        const h = -0.16 + 0.055 * i,
            z = i % 2 ? -0.44 : -0.13,
            r = i % 2 ? 0.23 : 0.47;
        const k = h + 0.025 * Math.sin(i * 10);
        quad(
            i % 2 ? 0xd99653 : 0xffcf86,
            [-0.502, h, z],
            [-0.502, k, r],
            [-0.502, k + 0.002, r],
            [-0.502, h + 0.011, z],
        );
    }
    quad(0xffdb99, [-0.503, 0.223, -0.5], [-0.503, 0.223, 0.5], [-0.503, 0.25, 0.5], [-0.503, 0.25, -0.5]);
    const result = new T.BufferGeometry();
    result.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    result.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    result.setIndex(indices);
    result.userData.quads = faces;
    return result;
}

const UP = new T.Vector3(0, 1, 0);

class Planks extends T.InstancedMesh {
    #object = new T.Object3D();
    #turn = new T.Quaternion();
    #order = Array.from({ length: LIMIT * 6 }, (_, index) => ({ index, depth: 0 }));
    #visible = [];
    #tints = new Uint8Array(LIMIT * 6);
    #transform = new T.Matrix4();
    #pixels = Array.from({ length: 4 }, () => new T.Vector3());
    constructor() {
        super(pine(), new T.MeshBasicMaterial({ vertexColors: true }), LIMIT * 6);
        this.frustumCulled = false;
        this.castShadow = true;
        this.instanceMatrix.setUsage(T.DynamicDrawUsage);
        this.count = 0;
    }
    half(index, x, y, z, sign, scale, tilt, spin, flip = 0, yaw = 0) {
        const obj = this.#object;
        obj.position.set(x, y, z);
        obj.rotation.set(flip + (sign > 0 ? 0 : Math.PI), spin, tilt, 'ZYX');
        if (yaw) obj.quaternion.premultiply(this.#turn.setFromAxisAngle(UP, yaw));
        obj.scale.copy(scale);
        obj.updateMatrix();
        const tint = index % TIMBER.length;
        this.#tints[this.count] = tint;
        this.setColorAt(this.count, TIMBER[tint]);
        this.setMatrixAt(this.count++, obj.matrix);
    }
    // The software renderer has no depth buffer. Instances are emitted
    // back-to-front, using exactly the same coloured quads as WebGL.
    paintInstances(ctx, view, width, height) {
        const { position } = this.geometry.attributes;
        const pt = this.#pixels;
        this.#visible.length = this.count;
        for (let i = 0; i < this.count; i++) {
            this.getMatrixAt(i, this.#transform);
            const slot = this.#order[i];
            slot.depth = this.#transform.premultiply(this.matrixWorld).premultiply(view).elements[14];
            this.#visible[i] = slot;
        }
        this.#visible.sort((a, b) => b.depth - a.depth);
        for (const { index: i } of this.#visible) {
            this.getMatrixAt(i, this.#transform);
            this.#transform.premultiply(this.matrixWorld).premultiply(view);
            for (const { index, tones, seam } of this.geometry.userData.quads) {
                const color = tones[this.#tints[i]];
                for (let j = 0; j < 4; j++) {
                    const p = pt[j].fromBufferAttribute(position, index + j).applyMatrix4(this.#transform);
                    p.x = ((1 + p.x) * width) / 2;
                    p.y = ((1 - p.y) * height) / 2;
                }
                const [a, b, c, d] = pt;
                if ((b.x - a.x) * (c.y - a.y) >= (c.x - a.x) * (b.y - a.y)) continue;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.lineTo(c.x, c.y);
                ctx.lineTo(d.x, d.y);
                ctx.closePath();
                ctx.fillStyle = color;
                ctx.fill();
                if (seam) {
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 0.48;
                    ctx.stroke();
                }
            }
        }
    }
}

export class BoardScene {
    #root = new T.Group();
    #batch = new Planks();
    #scale = new T.Vector3();
    #badge = new T.Group();
    #chalk = new T.Group();
    #goal = new T.Group();
    #guide = new T.Group();
    #prints = new T.Group();
    #floor = new T.Group();
    #base = new T.Group();
    #sliding;
    #deck;
    #last;
    #previous;
    #resetAt;
    #reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    constructor(scene, builder) {
        const root = this.#root;
        this.#deck = builder.material(0xb56a46);
        root.visible = false;
        this.#sliding = new SlidingRack(scene, builder);
        scene.add(this.#base, root, this.#floor, this.#prints);
        this.#base.visible = false;
        this.#floor.visible = this.#prints.visible = false;
        // A low weighted base, two lacquered uprights and brass shoes.
        const box = (w, h, d, c, x, y, z) => builder.box(this.#base, w, h, d, c, x, y, z);
        const basic = (color) => new T.MeshBasicMaterial({ color });
        const gold = basic(GOLD),
            ivory = basic(IVORY),
            red = basic(VERMILION);
        const shadow = builder.disc(
            this.#floor,
            0.53,
            0.53,
            0.003,
            28,
            new T.MeshBasicMaterial({ color: 0x092c40, opacity: 0.38, transparent: true }),
            0,
            0.017,
            0,
        );
        shadow.scale.x = 0.7;
        for (const side of [-1, 1]) {
            const z = side * 0.321;
            box(0.55, 0.069, 0.112, INK, 0, 0.054, z);
            box(0.45, 0.035, 0.105, TEAL, 0, 0.101, z);
            box(0.074, 0.89, 0.076, INK, 0.026, 0.56, z);
            box(0.008, 0.82, 0.05, TEAL, -0.015, 0.56, z);
            for (const y of [0.19, 0.93]) box(0.092, 0.045, 0.095, gold, 0.024, y, z);
            box(0.12, 0.12, 0.104, VERMILION, 0.026, 0.158, z);
        }
        box(0.1, 0.065, 0.6, INK, 0.027, 0.31, 0);
        box(0.08, 0.09, 0.61, TEAL, 0.027, 0.79, 0);
        box(0.42, 0.07, 0.75, INK, 0, 0.991, 0);
        box(0.41, 0.021, 0.008, gold, 0, 0.985, 0.379);
        for (const side of [-1, 1]) box(0.43, 0.04, 0.05, red, 0, 1.027, 0.33 * side);
        // Badge, aiming mark and chalk use planar meshes on the actual front face.
        const face = (group, r, c, x = 0, y = 0, z = 0) => {
            const mesh = builder.mesh(group, new T.CircleGeometry(r, 22), c, x, y, z);
            mesh.rotation.y = -Math.PI / 2;
            return mesh;
        };
        root.add(this.#batch);
        const front = this.#guide;
        front.rotation.y = -Math.PI / 2;
        builder.mesh(front, new T.RingGeometry(0.105, 0.12, 34), red);
        builder.mesh(front, new T.RingGeometry(0.094, 0.104, 34), ivory);
        builder.mesh(front, new T.CircleGeometry(0.033, 20), red);
        for (const side of [-1, 1]) {
            builder.box(front, 0.1, 0.014, 0.003, red, side * 0.19, 0, 0);
            builder.box(front, 0.014, 0.1, 0.003, red, 0, side * 0.19, 0);
        }
        // Raised lacquer trim forms an index tab on the next record sheet.
        const trim = basic(0x753523),
            lemon = basic(0xffeb35);
        builder.box(this.#goal, 0.054, 0.032, 0.605, trim, 0, 0.286, -0.31);
        builder.box(this.#goal, 0.035, 0.026, 0.596, lemon, 0, 0.298, -0.302);
        builder.box(this.#goal, 0.062, 0.573, 0.023, trim, 0, 0.004, -0.018);
        builder.box(this.#goal, 0.035, 0.562, 0.023, lemon, 0, 0.005, -0.008);
        builder.box(this.#goal, 0.095, 0.096, 0.022, trim, 0, 0.28, 0.006).rotation.z = Math.PI / 4;
        builder.box(this.#goal, 0.07, 0.07, 0.022, lemon, 0, 0.28, 0.011).rotation.z = Math.PI / 4;
        builder.box(this.#goal, 0.025, 0.025, 0.022, ivory, 0, 0.28, 0.016).rotation.z = Math.PI / 4;

        // An outlined heel, ball and five toes keep the last contact legible
        // at the edge of the board even when the wood is strongly lit.
        const sole = (y, z, r, w, h) => {
            face(this.#chalk, r + 0.009, trim, 0, y, z).scale.set(w, h, 1);
            face(this.#chalk, r, ivory, -0.003, y, z).scale.set(w, h, 1);
        };
        sole(0.014, 0, 0.053, 1.3, 0.78);
        sole(-0.059, 0.009, 0.036, 1.09, 0.92);
        for (let i = 0; i < 5; i++) sole(0.088 - i * i * 0.0014, -0.062 + i * 0.033, 0.016 - i * 0.0015, 1, 1);
        this.#chalk.rotation.x = -0.22;
        const badge = this.#badge;
        face(badge, 0.138, gold);
        face(badge, 0.115, basic(TEAL), -0.004);
        for (let i = 0; i < 5; i++) {
            const t = (i * Math.PI * 2) / 5;
            face(badge, 0.034, ivory, -0.008, 0.057 * Math.cos(t), 0.057 * Math.sin(t));
        }
        face(badge, 0.026, red, -0.012);
        for (const group of [this.#guide, this.#goal, this.#chalk, this.#badge]) scene.add(group);
        for (const dz of [-0.13, 0.13]) {
            const foot = builder.disc(
                this.#prints,
                0.078,
                0.078,
                0.002,
                16,
                new T.MeshBasicMaterial({ color: 0xfff5d1, opacity: 0.53, transparent: true }),
                dz,
                0.025,
                dz,
            );
            foot.scale.x = 1.63;
            foot.rotation.y = dz;
        }
    }
    #pieces(last, clock, b) {
        if (!last || this.#reduced.matches) return;
        const { width, height, spacing } = b;
        // Broken halves keep the frame in which they were struck, even while
        // the empty carrier is moving toward a new challenge.
        const centre = last.center ?? b;
        const yaw = centre.yaw ?? 0;
        const nx = Math.cos(yaw),
            nz = -Math.sin(yaw);
        const offsetX = centre.x - this.#root.position.x;
        const offsetZ = centre.z - this.#root.position.z;
        for (let i = 0; i < last.score; i++) {
            const t = clock - fractureTime(last, i);
            if (t < 0 || t > 0.73) continue;
            // Faster sheets overtake the previous ones. Vary launch, lift and spin
            // independently so coincident physical hits do not look like a single slab.
            const speed = 1.85 + ((i * 5) % 8) * 0.36 + last.score * 0.058;
            const side = i % 2 ? 1 : -1;
            const scale = this.#scale.set(0.72 * spacing, height, width).multiplyScalar(1 - ease((t - 0.53) / 0.2));
            for (const sign of [-1, 1]) {
                const y0 = centre.y + sign * height * 0.25;
                const vy = sign * (0.92 + ((i * 5 + 3) % 7) * 0.34);
                const floor = 0.19,
                    gravity = 9.81;
                const land = (vy + Math.sqrt(vy * vy + 2 * gravity * (y0 - floor))) / gravity;
                const flight = Math.min(t, land),
                    bounce = t - flight;
                const y =
                    y0 +
                    (vy - (gravity * flight) / 2) * flight +
                    Math.max(0, (0.18 * (gravity * land - vy) - (gravity * bounce) / 2) * bounce);
                const travel = flight + 0.18 * bounce;
                const along = spacing * (i + 0.36) + speed * travel;
                const across = side * travel * (0.36 + ((i * 3) % 5) * 0.52);
                this.#batch.half(
                    i,
                    offsetX + nx * along - nz * across,
                    y - this.#root.position.y,
                    offsetZ + nz * along + nx * across,
                    sign,
                    scale,
                    sign * travel * (4.2 + ((i * 7) % 11) * 0.84),
                    side * travel * (1.2 + ((i * 5) % 9) * 0.7),
                    travel * sign * (3.4 + ((i * 3) % 5) * 1.41),
                    yaw,
                );
            }
        }
    }
    paint(b, clock, playerRoot) {
        if (this.#root.visible !== !!b) this.#deck.color.setHex(b ? 0x704743 : 0xb56a46);
        if (!b) {
            this.#sliding.hide();
            this.#base.visible = false;
            this.#root.visible =
                this.#floor.visible =
                this.#prints.visible =
                this.#guide.visible =
                this.#chalk.visible =
                this.#badge.visible =
                this.#goal.visible =
                    false;
            this.#last = this.#previous = this.#resetAt = null;
            return;
        }
        const { x, y, z, count, width, height, spacing, last } = b;
        const yaw = b.yaw ?? 0;
        const nx = Math.cos(yaw),
            nz = -Math.sin(yaw);
        const mid = spacing * (count - 1) * 0.5;
        const midpoint = this.#root.position.set(x + nx * mid, y, z + nz * mid);
        this.#root.visible = true;
        this.#base.visible = this.#floor.visible = !b.moving;
        if (b.moving) this.#sliding.paint(b, clock, midpoint, this.#reduced.matches, playerRoot);
        else {
            this.#sliding.hide();
            this.#base.position.set(midpoint.x, 0, midpoint.z);
            this.#floor.position.copy(this.#base.position);
        }
        if (last?.id !== this.#last?.id) {
            this.#previous = last ? this.#last : null;
            this.#resetAt = null;
        }
        this.#last = last;
        if (last?.finished && b.ready && this.#resetAt == null) this.#resetAt = clock;
        const reloading = last?.finished && b.ready;
        // A clean sweep leaves one short beat of empty air before the next stack rises.
        const restoreAge =
            reloading && !this.#reduced.matches ? clock - this.#resetAt - (last.score === last.total ? 0.075 : 0) : 1;
        const striking = last && !b.ready;
        let broken = 0;
        if (striking)
            while (broken < last.score && (this.#reduced.matches || clock >= fractureTime(last, broken))) broken++;
        const front = x + spacing * broken;
        const shake =
            !this.#reduced.matches && striking
                ? Math.sin((clock - last.time) * 90) * Math.exp(-13 * Math.max(0, clock - last.time)) * 0.024
                : 0;
        this.#batch.count = 0;
        for (let i = count - 1; i >= 0; i--) {
            if (i < broken) continue;
            const refill = last?.score === last?.total ? count : (last?.score ?? 0);
            const appear = reloading && i < refill ? ease((restoreAge - (refill - i - 1) * 0.008) / 0.1) : 1;
            if (!appear) continue;
            const sx = i * spacing + spacing * 0.36 - mid + shake;
            const scale = this.#scale.set(spacing * 0.72, height * appear, width);
            for (const sign of [-1, 1])
                this.#batch.half(
                    i,
                    nx * sx,
                    -height * (0.5 - appear * (0.5 + sign * 0.25)),
                    nz * sx,
                    sign,
                    scale,
                    0,
                    0,
                    0,
                    yaw,
                );
        }
        this.#pieces(this.#previous, clock, b);
        this.#pieces(last, clock, b);
        this.#batch.instanceMatrix.needsUpdate = true;
        if (this.#batch.instanceColor) this.#batch.instanceColor.needsUpdate = true;
        const open = broken === count;
        const loaded = restoreAge >= 0.06 + (last?.score ?? 0) * 0.008;
        this.#guide.visible = !open && loaded;
        const guideDepth = spacing * broken + shake - 0.003;
        this.#guide.rotation.y = yaw - Math.PI / 2;
        this.#guide.position.set(x + nx * guideDepth, y, z + nz * guideDepth);
        this.#goal.visible = !b.moving && loaded && b.best < count && broken <= b.best;
        this.#goal.position.set(x + spacing * (b.best + 0.36) + shake, y, z + width / 2 + 0.023);
        const stop = last?.stop ?? (reloading && last.score < last.total ? last.point : null);
        this.#chalk.visible = !b.moving && !!stop && !open && loaded;
        if (stop)
            this.#chalk.position.set(
                front + shake - 0.009,
                T.MathUtils.clamp(stop.y, y - height * 0.5 + 0.11, y + height * 0.5 - 0.11),
                T.MathUtils.clamp(stop.z, z - width * 0.5 + 0.084, z + width * 0.5 - 0.084),
            );
        this.#prints.visible = !b.moving && !!last;
        if (this.#prints.visible) this.#prints.position.set(last.origin.x, 0, last.origin.z);
        this.#badge.visible = open || !!(last?.finished && last.score === last.total && !loaded);
        const badgeCentre = last?.center ?? b;
        const badgeDepth = spacing * (last?.center ? last.total : broken) - 0.008;
        const bearing = badgeCentre.yaw ?? 0;
        this.#badge.rotation.y = bearing;
        this.#badge.position.set(
            badgeCentre.x + Math.cos(bearing) * badgeDepth,
            badgeCentre.y,
            badgeCentre.z - Math.sin(bearing) * badgeDepth,
        );
        this.#badge.scale.setScalar(!last || this.#reduced.matches ? 1 : 0.35 + 0.75 * ease((clock - last.time) / 0.1));
    }
}
