import * as T from 'three';

const TAU = Math.PI * 2;
const flat = -Math.PI / 2;
const smooth = T.MathUtils.smoothstep;

// The coloured floor is a single static decal. Its UVs span the same eight
// by six metres as the solver walls. Draw the white paint inside the line.
function court(map, radius) {
    const c = map.image;
    const pixels = 192;
    c.width = 8 * pixels;
    c.height = 6 * pixels;
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2);
    g.scale(pixels, pixels);
    g.fillStyle = '#a94750';
    g.fillRect(-4, -3, 8, 6);
    g.strokeStyle = '#c85655';
    g.lineWidth = 0.135;
    g.beginPath();
    for (let i = -20; i <= 20; i++) {
        g.moveTo(i * 0.39 - 2.25, 3);
        g.lineTo(i * 0.39 + 2.25, -3);
    }
    g.stroke();
    const edge = g.createRadialGradient(0, 0, radius, 0, 0, 5);
    edge.addColorStop(0, '#4c224000');
    edge.addColorStop(1, '#351c40a0');
    g.fillStyle = edge;
    g.fillRect(-4, -3, 8, 6);
    const field = g.createRadialGradient(0, 0, 0, 0, 0, radius);
    field.addColorStop(0, '#409e9c');
    field.addColorStop(0.85, '#288b8f');
    field.addColorStop(1, '#217781');
    g.fillStyle = field;
    g.beginPath();
    g.arc(0, 0, radius, 0, TAU);
    g.fill();
    g.strokeStyle = '#0718322d';
    g.lineWidth = 0.009;
    g.beginPath();
    for (let j = -7; j <= 7; j++) {
        g.moveTo(j * 0.5, -3);
        g.lineTo(j * 0.5, 3);
        g.moveTo(-4, j * 0.5);
        g.lineTo(4, j * 0.5);
    }
    g.stroke();

    g.lineWidth = 0.054;
    g.strokeStyle = '#632f47';
    g.strokeRect(-3.97, -2.97, 7.94, 5.94);
    for (const side of [-1, 1])
        for (const end of [-1, 1]) {
            g.fillStyle = '#633242';
            g.beginPath();
            g.moveTo(4 * side, 3 * end);
            g.lineTo(3.53 * side, 3 * end);
            g.lineTo(4 * side, 2.53 * end);
            g.fill();
            g.fillStyle = '#f8af64';
            g.beginPath();
            g.arc(3.865 * side, 2.865 * end, 0.042, 0, TAU);
            g.fill();
        }
    function line(color, r, width) {
        g.beginPath();
        g.arc(0, 0, r, 0, TAU);
        g.strokeStyle = color;
        g.lineWidth = width;
        g.stroke();
    }
    line('#17354bb5', radius - 0.046, 0.15);
    line('#fff9e7', radius - 0.046, 0.092);

    // Short inward chevrons indicate where to retreat without adding HUD text.
    g.fillStyle = '#ffe2ae9e';
    for (let i = 0; i < 16; i++) {
        g.rotate(TAU / 16);
        const x = radius + 0.18;
        g.beginPath();
        g.moveTo(x, -0.115);
        g.lineTo(x - 0.08, 0);
        g.lineTo(x, 0.115);
        g.lineTo(x + 0.05, 0.115);
        g.lineTo(x - 0.025, 0);
        g.lineTo(x + 0.05, -0.115);
        g.fill();
    }
    map.needsUpdate = true;
}

function texture() {
    const map = new T.CanvasTexture(document.createElement('canvas'));
    map.colorSpace = T.SRGBColorSpace;
    return map;
}

function marker(unsafe, team) {
    const map = texture();
    map.image.width = map.image.height = 192;
    const ctx = map.image.getContext('2d');
    ctx.translate(96, 96);
    const disc = (r, fill) => {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.fillStyle = fill;
        ctx.fill();
    };
    disc(79, '#09234160');
    if (unsafe) {
        ctx.save();
        ctx.clip();
        ctx.lineWidth = 13;
        ctx.strokeStyle = '#ffad4d92';
        for (let i = -5; i <= 5; i++) {
            ctx.beginPath();
            ctx.moveTo(i * 34 - 90, 90);
            ctx.lineTo(i * 34 + 90, -90);
            ctx.stroke();
        }
        ctx.restore();
    }
    ctx.lineWidth = unsafe ? 9 : 5;
    ctx.strokeStyle = unsafe ? '#ffcd62' : team;
    ctx.beginPath();
    ctx.arc(0, 0, 81, 0, TAU);
    ctx.stroke();
    disc(18, '#11233b');
    disc(13, unsafe ? '#ffdc67' : team);
    if (unsafe) disc(7, '#de332e');
    return map;
}

class FootMark {
    #safe;
    #danger;
    #spot;
    #arc;
    constructor(scene, builder, team, danger) {
        this.#safe = marker(false, team);
        this.#danger = danger;
        this.#spot = builder.mesh(
            scene,
            new T.PlaneGeometry(1.08, 1.08),
            new T.MeshBasicMaterial({ map: this.#safe, transparent: true, depthWrite: false }),
        );
        this.#spot.rotation.x = flat;
        this.#arc = builder.mesh(
            scene,
            new T.RingGeometry(1.009, 1.066, 24, 1, -0.25, 0.5),
            new T.MeshBasicMaterial({ color: 0xffda65, transparent: true, depthWrite: false }),
            0,
            0.019,
            0,
        );
        this.hide();
    }
    hide() {
        this.#spot.visible = this.#arc.visible = false;
    }
    paint(root, radius, outside, clock, reduced) {
        const [x, , z] = root;
        this.#spot.visible = true;
        this.#spot.position.set(x, 0.024, z);
        this.#spot.material.map = outside ? this.#danger : this.#safe;
        const range = Math.hypot(x, z);
        this.#arc.visible = range > radius - 1.15;
        if (!this.#arc.visible) return;
        this.#arc.scale.setScalar(radius);
        this.#arc.rotation.set(flat, 0, -Math.atan2(z, x));
        const blink = outside && !reduced ? 0.86 + 0.14 * Math.cos(clock * 9) : 1;
        this.#arc.material.opacity = smooth(range, radius - 1.15, radius - 0.18) * blink;
    }
}

export class RingScene {
    #regular;
    #mat;
    #map = texture();
    #radius;
    #markers;
    #seal;
    #wave;
    #reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    constructor(scene, builder, regular) {
        this.#regular = regular;
        this.#mat = builder.mesh(
            scene,
            new T.PlaneGeometry(8, 6),
            new T.MeshStandardMaterial({
                color: 0xc6cfd5,
                map: this.#map,
                roughness: 1,
            }),
            0,
            0.009,
            0,
        );
        this.#mat.rotation.x = flat;
        this.#mat.visible = false;
        const danger = marker(true);
        this.#markers = [
            new FootMark(scene, builder, '#9cffff', danger),
            new FootMark(scene, builder, '#ffb79c', danger),
        ];
        this.#seal = builder.ring(
            scene,
            0.51,
            0.076,
            new T.MeshBasicMaterial({ color: 0xffce51, transparent: true, depthWrite: false }),
            0,
            0.036,
            0,
        );
        this.#wave = builder.ring(
            scene,
            1,
            0.053,
            new T.MeshBasicMaterial({ color: 0xfff5da, transparent: true, depthWrite: false }),
            0,
            0.04,
            0,
        );
        // The halo stays at the down location even as the ragdoll slides away.
        // Only this thin marker is drawn through the body, never the whole mat.
        this.#seal.material.depthTest = false;
        this.#seal.renderOrder = 10;
        this.#seal.visible = this.#wave.visible = false;
    }
    paint(ring, f) {
        if (this.#mat.visible !== !!ring) {
            this.#mat.visible = !!ring;
            for (const m of this.#regular) m.visible = !ring;
            if (!ring) {
                this.#markers.forEach((m) => m.hide());
                this.#seal.visible = this.#wave.visible = false;
            }
        }
        if (!ring) return;
        const { radius, playerOutside, opponentOutside, point, time } = ring;
        if (this.#radius !== radius) {
            court(this.#map, radius);
            this.#radius = radius;
        }
        const reduced = this.#reduced.matches;
        this.#markers[0].paint(f.root, radius, playerOutside, f.clock, reduced);
        this.#markers[1].paint(f.opponent.root, radius, opponentOutside, f.clock, reduced);
        this.#seal.visible = !!point;
        const age = f.clock - time;
        this.#wave.visible = !!point && !reduced && age >= 0 && age < 0.64;
        if (!point) return;
        this.#seal.position.set(point.x, 0.036, point.z);
        this.#wave.position.set(point.x, 0.04, point.z);
        if (this.#wave.visible) {
            const t = age / 0.64;
            this.#wave.scale.setScalar(0.44 + 1.08 * (1 - (1 - t) ** 3));
            this.#wave.material.opacity = 1 - t;
        }
    }
    // Include the nearest route back to the circle, even when a corner
    // puts both athletes outside the same side of a narrow portrait view.
    static frame(f, focus, aspect, offset) {
        const [x, y, z] = f.root,
            [a, b, c] = f.opponent.root;
        const radius = f.match.ring.radius;
        const ratio = (u, v) => radius / Math.max(radius, Math.hypot(u, v));
        const s = ratio(x, z),
            t = ratio(a, c);
        const left = Math.min(x - 1, a - 1, x * s - 0.42, a * t - 0.42);
        const right = Math.max(x + 1, a + 1, x * s + 0.42, a * t + 0.42);
        const near = Math.max(z, c, z * s, c * t);
        const far = Math.min(z, c, z * s, c * t);
        focus.set((right + left) / 2, 1.02 + (y + b) * 0.2, (near + far) / 2);
        // A collision can launch a ragdoll while the walking root is still at y=0.
        // Fit the real articulated pose below the timer and above the lower controls.
        const length = Math.hypot(offset.y, offset.z);
        const up = offset.z / length,
            depth = offset.y / length;
        let top = 0,
            bottom = -(near - focus.z) * depth - 0.09;
        for (const athlete of [f, f.opponent]) {
            for (const [p] of athlete.parts) {
                const projected = p.y * up - (p.z - focus.z) * depth;
                top = Math.max(top, projected + 0.19);
                bottom = Math.min(bottom, projected - 0.09);
            }
        }
        const height = Math.max(
            4.3 + Math.abs(y - b) + (near - far) * 0.42,
            Math.max(3.94, right - left) / aspect,
            (top - bottom) / 0.65,
        );
        focus.y = T.MathUtils.clamp(focus.y, (top - height * 0.31) / up, (bottom + height * 0.34) / up);
        return height;
    }
}
