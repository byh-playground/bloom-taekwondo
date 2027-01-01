import { ParticleFloor } from '../../sdk/particles.js';

// Recorded poses, the game world and the two replay cameras all use metres.
const HZ = 120;
const STEP_MS = 1000 / HZ;
const CAPACITY = 96;
// [cloth puffs, short pressure marks, sweat, grains, impact shards]. Only the grains
// have enough mass and lifetime to stay visible when they hit the mat.
const BODY = [4, 5, 0, 6];
const HEAD = [2, 4, 6, 3];
const DRIVE = [6, 4, 0, 5];
const DUST = 0,
    STROKE = 1,
    DROP = 2,
    GRAIN = 3,
    SHARD = 4;

// Only the initial spray is random. Replaying a confirmed strike reproduces
// its velocities, including the 180-degree rotation for the other seat.
export class ImpactParticles {
    #pool = Array.from({ length: CAPACITY }, () => ({ life: 0 }));
    #cursor = 0;
    #active = false;
    #seed;
    #radius = Infinity;
    #floor = new ParticleFloor({
        height: 0,
        contains: (x, z) => x * x + z * z <= this.#radius * this.#radius,
    });
    #head = {};
    #tail = {};
    #random() {
        let x = this.#seed;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.#seed = x;
        return (x >>> 0) / 4294967296;
    }
    reset() {
        for (const p of this.#pool) p.life = 0;
        this.#cursor = 0;
        this.#active = false;
    }
    emit(hit, clock, away) {
        this.#active = true;
        const { x, y, z, dx, dy, dz, power, red } = hit;
        const side = away ? -1 : 1;
        this.#seed =
            Math.imul(hit.id ?? 1, 0x9e3779b1) ^
                Math.round(x * side * 8192) ^
                Math.imul(Math.round(y * 1000), 65537) ^
                Math.round(z * side * 4096) ^
                (red ? 0x72cef : 0) || 1;
        const intensity = hit.decisive ? 1 : hit.break ? 0.91 : hit.counter ? 0.8 : hit.heavy || hit.air ? 0.7 : 0.42;
        const force = (0.65 + intensity * 0.5) * (0.68 + 0.46 * power);
        const mix = hit.head ? HEAD : hit.push ? DRIVE : BODY;
        const amount = (0.44 + intensity) * (0.8 + 0.2 * power);
        // The contact drives a narrow fan forward. Grit can shake loose on
        // either side, while sweat carries the motion of a turning head.
        // Emit the extra impulse last so the ordinary spray retains its
        // original seed, spread and bounce even when a kick ends the bout.
        const shards = hit.decisive ? 10 : hit.heavy ? 5 : 0;
        for (let kind = 0; kind <= SHARD; kind++) {
            const count = kind === SHARD ? shards : Math.round(mix[kind] * amount);
            for (let i = 0; i < count; i++) {
                const p = this.#pool[this.#cursor];
                this.#cursor = (this.#cursor + 1) % CAPACITY;
                p.kind = kind;
                p.birth = clock;
                p.tick = 0;
                p.bounces = 0;
                p.x = x;
                p.y = y;
                p.z = z;
                const scatter = kind === GRAIN ? 0.85 : hit.push ? 0.31 : 0.49;
                const spreadX = (this.#random() * 2 - 1) * side * scatter;
                const spreadZ = (this.#random() * 2 - 1) * side * scatter;
                // Separate pressure marks across the striking foot. Keep their
                // main velocity in the direction of impact, even on an axe kick.
                const lift = (this.#random() * 2 - 1) * scatter;
                const fan =
                    kind === STROKE || kind === SHARD
                        ? ((i + 0.25 + this.#random() * 0.5) / count - 0.5) *
                          (kind === SHARD ? 2.2 : hit.push ? 1.25 : 1.7)
                        : 0;
                const along = kind === GRAIN ? 0.44 : kind === DUST ? 0.55 : 1;
                const speed = force * (0.7 + this.#random() * 0.6);
                let velocity;
                p.restitution = 0;
                p.friction = 0.42;
                if (kind === DUST) {
                    velocity = speed * 5.1;
                    p.drag = 7;
                    p.gravity = 0.6;
                    p.life = 27 + this.#random() * 13;
                    p.size = 0.12 + this.#random() * 0.09;
                } else if (kind === STROKE) {
                    velocity = speed * 14;
                    p.drag = 10;
                    p.gravity = 3;
                    p.life = 20 + this.#random() * 6;
                    p.size = 0.052 + this.#random() * 0.033;
                } else if (kind === DROP) {
                    velocity = speed * 4.2;
                    p.drag = 2.2;
                    p.gravity = 15;
                    p.life = 31 + this.#random() * 21;
                    p.size = 0.034 + this.#random() * 0.023;
                } else if (kind === SHARD) {
                    velocity = (i % 4 === 1 ? -0.52 : 1) * force * (15 + this.#random() * 7);
                    p.drag = 13;
                    p.gravity = 10;
                    p.life = 16 + this.#random() * 10;
                    p.size = (hit.decisive ? 0.091 : 0.071) * (0.72 + this.#random() * 0.55);
                } else {
                    velocity = speed * 3.6;
                    p.drag = 1.8 + this.#random();
                    p.gravity = 19 + this.#random() * 6;
                    p.restitution = 0.29 + this.#random() * 0.2;
                    p.life = 78 + this.#random() * 24;
                    p.size = 0.024 + this.#random() * 0.023;
                }
                p.life = Math.round(p.life);
                p.vx = velocity * (along * dx + spreadX - fan * dy * side);
                p.vz = velocity * (along * dz + spreadZ);
                p.vy =
                    velocity * (along * dy + lift + fan * Math.hypot(dx, dz)) +
                    (kind === DROP ? 2.25 : kind === DUST ? 0.9 : 0);
                p.tint = this.#random();
                p.trim = red ? '#873f36' : '#284d6b';
                p.accent = hit.break || hit.counter;
            }
        }
    }
    advance(clock, radius = Infinity) {
        if (!this.#active) return false;
        this.#radius = radius;
        let active = false;
        for (const p of this.#pool) {
            if (!p.life) continue;
            // Expose the first two substeps even on the contact frame. A zero
            // delta never advances again, and a long tab gap costs no catch-up.
            const target = 2 + Math.floor((clock - p.birth) * HZ + 1e-6);
            if (target >= p.life || target < p.tick) {
                p.life = 0;
                continue;
            }
            while (p.tick < target) {
                if (this.#floor.step(p, STEP_MS)) p.bounces++;
                p.tick++;
            }
            active = true;
        }
        this.#active = active;
        return active;
    }
    paint(ctx, scene, unit) {
        if (!this.#active) return;
        const cell = Math.max(1.5, Math.min(3, unit * 0.02));
        const scale = Math.min(unit, scene.height * 0.34) / cell;
        ctx.save();
        ctx.scale(cell, cell);
        for (const p of this.#pool) {
            if (!p.life) continue;
            const left = 1 - p.tick / p.life;
            const head = scene.worldToScreenInto(p.x, p.y, p.z, this.#head);
            const x = Math.round(head.x / cell),
                y = Math.round(head.y / cell);
            if (p.kind === DUST) {
                // Three offset tiers keep the expanding cloth dust blocky
                // without surrounding the silhouette with a glowing outline.
                const r = Math.max(2, Math.round(p.size * scale * (1.35 - left * 0.85)));
                const half = Math.round(r * 0.58);
                ctx.globalAlpha = 0.48 * left * left;
                ctx.fillStyle = '#906a4e';
                ctx.fillRect(x - half, y + half, half * 2, r - half + 1);
                ctx.fillRect(x - r, y + half - 1, r * 2, 2);
                ctx.globalAlpha = 0.76 * left * left;
                ctx.fillStyle = p.tint < 0.45 ? '#e6cda2' : '#fff1d9';
                ctx.fillRect(x - r, y - half, r * 2, half * 2);
                ctx.fillRect(x - half, y - r, half * 2, r - half);
                ctx.fillRect(x - half, y + half, half * 2, r - half);
                ctx.globalAlpha *= 0.8;
                ctx.fillStyle = '#fff9e8';
                ctx.fillRect(x - half, y - r, half, 2);
            } else if (p.kind === GRAIN) {
                const width = Math.max(1, Math.round(p.size * scale));
                ctx.globalAlpha = Math.min(0.88, left * 2.3) * (p.bounces ? 0.68 : 1);
                ctx.fillStyle = p.tint < 0.3 ? p.trim : '#966a47';
                ctx.fillRect(x, y + 1, width, width);
                ctx.fillStyle = p.tint < 0.3 ? '#e1dbc5' : '#f9d79e';
                ctx.fillRect(x, y, width, width);
            } else {
                const drop = p.kind === DROP;
                const trail = Math.min(p.tick / HZ, drop ? 0.023 : 0.072);
                const tail = scene.worldToScreenInto(
                    p.x - p.vx * trail,
                    p.y - p.vy * trail,
                    p.z - p.vz * trail,
                    this.#tail,
                );
                const dx = tail.x / cell - x,
                    dy = tail.y / cell - y;
                const steps = Math.max(1, Math.min(34, Math.ceil(Math.hypot(dx, dy))));
                const size = Math.max(1, Math.round(scale * p.size * (0.67 + left)));
                ctx.globalAlpha = Math.min(1, left * 2.1);
                const shard = p.kind === SHARD;
                const edge = shard ? '#b5642e' : drop ? '#548899' : p.accent ? '#a0572c' : p.trim;
                const fill = shard ? '#fff4cb' : drop ? '#c0ebed' : p.accent ? '#ffdb8c' : '#ffdf98';
                for (let layer = 0; layer < 2; layer++) {
                    ctx.fillStyle = layer ? fill : edge;
                    for (let i = steps; i >= 0; i--) {
                        const f = i / steps;
                        const w = Math.max(1, Math.round(size * (1 - f)));
                        const u = x + Math.round(dx * f) - Math.floor(w / 2);
                        const v = y + Math.round(dy * f) - Math.floor(w / 2);
                        if (layer) ctx.fillRect(u, v, w, w);
                        else if (drop) ctx.fillRect(u, v + 1, w, w);
                        else ctx.fillRect(u - 1, v - 1, w + 2, w + 2);
                    }
                }
            }
        }
        ctx.restore();
    }
}
