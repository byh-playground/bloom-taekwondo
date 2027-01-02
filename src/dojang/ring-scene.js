import { paintSky } from './cliff-sky.js';
import { terrace, escarpment } from './cliff-stone.js';
import * as T from 'three';

const TAU = Math.PI * 2;
const flat = -Math.PI / 2;
const smooth = T.MathUtils.smoothstep;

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
        this.#spot.userData.groundDecal = true;
        this.#arc = builder.mesh(
            scene,
            new T.RingGeometry(0.964, 1.002, 24, 1, -0.25, 0.5),
            new T.MeshBasicMaterial({ color: 0xff8428, transparent: true, depthWrite: false }),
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
        this.#spot.scale.setScalar(0.86 - 0.46 * smooth(range, radius - 0.38, radius));
        this.#arc.visible = range > radius - 0.96;
        if (!this.#arc.visible) return;
        this.#arc.scale.setScalar(radius);
        this.#arc.rotation.set(flat, 0, -Math.atan2(z, x));
        const blink = outside && !reduced ? 0.86 + 0.14 * Math.cos(clock * 9) : 1;
        this.#arc.material.opacity = smooth(range, radius - 0.96, radius - 0.4) * blink;
    }
}

// Scatter a short fan of shale and grass from the actual take-off point.
// It keeps falling on its original trajectory even if the athlete tumbles sideways.
class Rockfall {
    #chips = [];
    #start;
    #x;
    #z;
    constructor(scene, builder) {
        const stone = new T.OctahedronGeometry(1);
        const palette = [0x39394d, 0x735856, 0xb17958, 0xe9b461, 0xeed679, 0x89964f].map(
            (color) => new T.MeshBasicMaterial({ color }),
        );
        for (let i = 0; i < 18; i++) {
            const m = builder.mesh(scene, stone, palette[i % palette.length]);
            m.visible = false;
            this.#chips.push(m);
        }
    }
    paint(root, radius, clock, falling) {
        if (falling && this.#start == null) {
            this.#start = clock;
            const factor = radius / Math.hypot(root[0], root[2]);
            this.#x = root[0] * factor;
            this.#z = root[2] * factor;
        }
        if (!falling && this.#start == null) return;
        const t = clock - this.#start;
        for (let i = 0; i < this.#chips.length; i++) {
            const m = this.#chips[i];
            m.visible = falling && t >= 0 && t < 1.12;
            if (!m.visible) continue;
            const across = Math.sin(i * 13.2) * 0.09 * (1 + 4 * t);
            const forward = 1 + t * (0.08 + ((i * 7) % 11) * 0.053);
            m.position.set(
                this.#x * forward - this.#z * across,
                t * (0.28 + ((i * 5) % 7) * 0.34 - 5 * t),
                this.#z * forward + this.#x * across,
            );
            const size = (0.023 + ((i * 3) % 7) * 0.008) * (1 - smooth(t, 0.7, 1.12));
            m.scale.set(size, size * (i % 6 > 3 ? 0.2 : 0.66), size * 0.57);
            m.rotation.set(i + t * 8, 2 * i + t * 13, i * 0.7 - t * 6);
        }
        if (!falling) this.#start = undefined;
    }
}

// A low layer of mountain mist passes in front of the rock, below the
// playable surface. It only overlaps the athlete at the end of the drop.
function mistBank() {
    const map = texture();
    const canvas = map.image;
    canvas.width = 1536;
    canvas.height = 512;
    const g = canvas.getContext('2d');
    const fog = g.createLinearGradient(0, 0, 0, 512);
    fog.addColorStop(0, '#ffd7ad00');
    fog.addColorStop(0.34, '#f8bb9e2b');
    fog.addColorStop(0.72, '#b1aec0af');
    fog.addColorStop(1, '#9e96b700');
    g.fillStyle = fog;
    g.fillRect(0, 0, 1536, 512);
    for (let i = 0; i < 45; i++) {
        const x = (i * 367) % 1536;
        const y = 94 + ((i * 79) % 289);
        g.fillStyle = i % 3 ? '#fff1cd24' : '#ffd9b536';
        g.beginPath();
        g.ellipse(x, y, 39 + ((i * 41) % 221), 1 + (i % 10), -0.037, 0, TAU);
        g.fill();
    }
    const fade = g.createLinearGradient(0, 0, 1536, 0);
    fade.addColorStop(0, 'transparent');
    fade.addColorStop(0.31, 'white');
    fade.addColorStop(0.69, 'white');
    fade.addColorStop(1, 'transparent');
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = fade;
    g.fillRect(0, 0, 1536, 512);
    return map;
}

export class RingScene {
    #regular;
    #scene;
    #builder;
    #mountain;
    #mist;
    #sky;
    #floor;
    #markers;
    #chips;
    #active = false;
    #fallAt;
    #orbit = 0;
    #heading = 0;
    #reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    constructor(scene, builder, regular) {
        this.#scene = scene;
        this.#builder = builder;
        this.#regular = regular;
    }
    // Other modes pay no cost for the panorama, baked rock faces or particles.
    #create() {
        const scene = this.#scene,
            builder = this.#builder;
        const sky = texture();
        paintSky(sky.image);
        this.#sky = builder.mesh(scene, new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: sky }));
        this.#mountain = escarpment();
        scene.add(this.#mountain);
        const deck = texture();
        terrace(deck.image);
        deck.anisotropy = 4;
        this.#floor = builder.mesh(
            scene,
            new T.PlaneGeometry(2, 2),
            new T.MeshStandardMaterial({ map: deck, roughness: 1, color: 0xc6cfd5, alphaTest: 0.5 }),
            0,
            0.001,
            0,
        );
        this.#floor.rotation.x = flat;
        this.#floor.userData.groundDecal = true;
        this.#mist = builder.mesh(
            scene,
            new T.PlaneGeometry(19, 6.4),
            new T.MeshBasicMaterial({ map: mistBank(), transparent: true, depthWrite: false }),
        );
        const danger = marker(true);
        this.#markers = ['#9cffff', '#ffb79c'].map((c) => new FootMark(scene, builder, c, danger));
        this.#chips = [new Rockfall(scene, builder), new Rockfall(scene, builder)];
    }
    prepare(renderer) {
        if (this.#sky) return;
        this.#create();
        for (const mesh of [this.#sky, this.#mist, this.#mountain, this.#floor]) {
            mesh.visible = false;
            if (renderer?.isWebGLRenderer && mesh.material.map) renderer.initTexture(mesh.material.map);
        }
    }
    select(ring) {
        if (this.#active === !!ring) return;
        this.#active = !!ring;
        this.prepare();
        for (const m of this.#regular) m.visible = !ring;
        this.#sky.visible = this.#mist.visible = this.#mountain.visible = this.#floor.visible = !!ring;
        if (!ring) {
            this.#fallAt = undefined;
            this.#markers.forEach((m) => m.hide());
            this.#chips.forEach((m) => m.paint(null, 0, 0, false));
        }
    }
    paint(f, camera) {
        const ring = f.match.ring;
        const { radius } = ring;
        const reduced = this.#reduced.matches;
        const sky = this.#sky;
        const height = Math.max(camera.top * 2.32, (camera.right * 2.12 * 1100) / 2560);
        sky.scale.set((height * 2560) / 1100, height, 1);
        sky.quaternion.copy(camera.quaternion);
        sky.position.copy(camera.position);
        sky.translateZ(-42);
        const aim = camera.position;
        sky.translateX(-height * 0.018 * Math.tanh(aim.x * 0.38));
        sky.translateY(-height * 0.03 * Math.tanh((aim.y - 4.8) * 0.46));
        this.#mist.quaternion.copy(camera.quaternion);
        this.#mist.position.set(0, -5.5, 0);
        this.#mist.translateZ(3.7);
        if (!reduced) this.#mist.translateX(1.2 * Math.sin(f.clock * 0.38));
        this.#mountain.scale.setScalar(radius);
        this.#floor.scale.setScalar(radius);
        for (let i = 0; i < 2; i++) {
            const root = i ? f.opponent.root : f.root;
            const falling = i ? ring.opponentFalling : ring.playerFalling;
            const unsafe = i ? ring.opponentOutside : ring.playerOutside;
            const marker = this.#markers[f.redSeat ? 1 - i : i];
            if (falling) marker.hide();
            else marker.paint(root, radius, unsafe, f.clock, reduced);
            this.#chips[i].paint(root, radius, f.clock, falling && !reduced);
        }
    }
    frame(f, focus, aspect, offset, heading = 0) {
        const ring = f.match.ring;
        const root = ring.playerFalling ? f.root : ring.opponentFalling ? f.opponent.root : null;
        if (!root) {
            this.#fallAt = undefined;
            this.#heading = heading;
        } else if (this.#fallAt == null || f.clock < this.#fallAt) {
            this.#fallAt = f.clock;
            // If someone goes over the far side, bring its tangent into view.
            // Choose the direction once, never reverse it as the body spins.
            const relative = Math.atan2(root[0], root[2]) - this.#heading;
            const angle = Math.atan2(Math.sin(relative), Math.cos(relative));
            this.#orbit = Math.sign(angle) * Math.max(0, Math.abs(angle) - 1.31);
        }
        const t = root ? smooth(f.clock - this.#fallAt, 0, 0.36) : 0;
        const yaw = this.#heading + this.#orbit * t;
        offset.set(Math.sin(yaw) * 10, 4.65 - 2 * t, Math.cos(yaw) * 10);
        return RingScene.frame(f, focus, aspect, offset, this.#reduced.matches);
    }
    static frame(f, focus, aspect, offset, reduced = false) {
        const [x, , z] = f.root,
            [a, , c] = f.opponent.root;
        const span = Math.hypot(offset.x, offset.z);
        const sin = offset.x / span,
            cos = offset.z / span;
        const length = offset.length(),
            up = span / length,
            depth = offset.y / length;
        const ring = f.match.ring;
        focus.set((x + a) * 0.5, 0, (z + c) * 0.5);
        const range = Math.hypot(focus.x, focus.z);
        if (range > ring.radius) focus.multiplyScalar(ring.radius / range);
        let top = 0,
            bottom = 0;
        let halfWidth = Math.max(1.93, Math.abs((x - a) * cos - (z - c) * sin) * 0.5 + 0.95);
        // Fit the actual articulated pose. Stop pulling back once the loser
        // has disappeared into the clouds several metres below the terrace.
        for (const fighter of [f, f.opponent]) {
            for (const [p] of fighter.parts) {
                const dx = p.x - focus.x,
                    dz = p.z - focus.z;
                const v = p.y * up - (dx * sin + dz * cos) * depth;
                top = Math.max(top, v + 0.22);
                bottom = Math.min(bottom, v - 0.15);
                halfWidth = Math.max(halfWidth, Math.abs(dx * cos - dz * sin) + 0.39);
            }
        }
        bottom = Math.max(bottom, -4.8);
        const height = Math.max(
            4.24 + Math.abs((x - a) * sin + (z - c) * cos) * 0.3,
            (Math.min(halfWidth, 5) * 2) / aspect,
            (top - bottom) / 0.68,
        );
        focus.y = T.MathUtils.clamp(0.61, top - 0.302 * height, bottom + 0.378 * height) / up;
        if (reduced || (ring.loss !== 'player' && ring.loss !== 'opponent')) return height;
        // Stop zooming away to fit two diverging bodies. Follow the actual
        // descent into the mist, then give the survivor the frame back.
        const lost = ring.loss === 'player' ? f : f.opponent;
        const winner = lost === f ? f.opponent : f;
        const hip = lost.parts[0][0];
        const elapsed = f.clock - ring.time;
        const follow = smooth(elapsed, 0, 0.48);
        const returnToMat = smooth(elapsed, 0.68, 1.43);
        const shot = Math.max(5.8, 3.94 / aspect);
        const lerp = T.MathUtils.lerp;
        const aimX = lerp(hip.x, winner.root[0], returnToMat);
        const aimZ = lerp(hip.z, winner.root[2], returnToMat);
        const aimY = lerp(Math.max(-4.6, hip.y) + 0.17 * shot, 0.56, returnToMat);
        focus.x = lerp(focus.x, aimX, follow);
        focus.z = lerp(focus.z, aimZ, follow);
        focus.y = lerp(focus.y, aimY, follow);
        return lerp(height, shot, follow);
    }
}
