import { ParticleFloor } from '../../sdk/particles.js';

// Recorded poses, the game world and the two replay cameras all use metres.
const HZ = 120;
const STEP_MS = 1000 / HZ;
const BLUE = ['#171854', '#245fff', '#21eaff', '#bdffff', '#fffef2'];
const RED = ['#571436', '#fd3026', '#ff8a0b', '#fff566', '#fffef2'];
const GOLD = ['#561444', '#f82e65', '#ffad11', '#fff772', '#fffef2'];
const CAPACITY = 224;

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
        const intensity = hit.ko ? 1 : hit.break ? 0.91 : hit.counter ? 0.8 : hit.heavy || hit.air ? 0.7 : 0.42;
        const force = (0.65 + intensity * 0.5) * (0.68 + 0.46 * power);
        const count = Math.round((30 + 64 * intensity) * (0.8 + 0.2 * power));
        const palette = red ? RED : BLUE;
        for (let i = 0; i < count; ++i) {
            const p = this.#pool[this.#cursor];
            this.#cursor = (this.#cursor + 1) % CAPACITY;
            // Hot grains flare at the point of contact. Fast, light sparks lose
            // momentum in air. The heavier chips survive the trip to the floor.
            const chip = i % 4 === 0;
            const hot = i % 4 === 1;
            const angle = this.#random() * Math.PI * 2;
            const vertical = this.#random() * 2 - 1;
            const horizontal = Math.sqrt(1 - vertical * vertical);
            const forward = (this.#random() < 0.23 ? -0.62 : 0.62) * (hit.push ? 1.28 : 1);
            const speed =
                force * (chip ? 2.6 + this.#random() * 4.3 : hot ? 3 + this.#random() * 7 : 9 + this.#random() * 16);
            p.x = x;
            p.y = y;
            p.z = z;
            p.vx = speed * (forward * dx + side * horizontal * Math.cos(angle));
            p.vy = speed * (forward * dy + vertical) + (chip ? 0.6 : 0);
            p.vz = speed * (forward * dz + side * horizontal * Math.sin(angle));
            p.drag = chip ? 1.7 + this.#random() : hot ? 10 : 8 + this.#random() * 6;
            p.gravity = chip ? 19 + this.#random() * 6 : 13;
            p.restitution = 0.31 + this.#random() * 0.28;
            p.friction = 0.24 + this.#random() * 0.35;
            p.life = Math.round(
                HZ *
                    (chip
                        ? 0.65 + this.#random() * 0.29
                        : hot
                          ? 0.095 + this.#random() * 0.065
                          : 0.17 + this.#random() * 0.16),
            );
            p.size = (chip ? 0.035 : hot ? 0.08 : 0.052) * (0.7 + this.#random() * 0.85) * force;
            p.colors = (hit.break || hit.counter) && this.#random() < 0.7 ? GOLD : palette;
            p.chip = chip;
            p.hot = hot;
            p.birth = clock;
            p.tick = 0;
            p.bounces = 0;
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
        // Project both ends through the current camera. A camera punch never
        // adds velocity to a spark, and only the effect is quantized to dots.
        const cell = Math.max(2, Math.min(5, Math.round(unit * 0.031)));
        ctx.save();
        ctx.scale(cell, cell);
        for (const p of this.#pool) {
            if (!p.life) continue;
            const heat = 1 - p.tick / p.life;
            const head = scene.worldToScreenInto(p.x, p.y, p.z, this.#head);
            const x = Math.round(head.x / cell),
                y = Math.round(head.y / cell);
            const trail = p.bounces ? 0 : Math.min(p.tick / HZ, p.chip ? 0.017 : 0.044);
            const tail = scene.worldToScreenInto(
                p.x - p.vx * trail,
                p.y - p.vy * trail,
                p.z - p.vz * trail,
                this.#tail,
            );
            const dx = tail.x / cell - x,
                dy = tail.y / cell - y;
            const steps = Math.min(18, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
            const size = Math.min(5, Math.max(1, Math.round(((p.size * unit) / cell) * (0.35 + heat))));
            const colors = p.colors;
            const core = p.bounces ? 2 : heat > 0.54 ? 4 : heat > 0.25 ? 3 : 2;
            ctx.globalAlpha = Math.min(1, heat * 3.5);
            // Bright fringes at speed. Small embers retain a single offset
            // shadow pixel instead of a dark outline larger than the ember.
            if (p.chip || steps < 2) {
                const left = x - Math.floor(size / 2),
                    top = y - Math.floor(size / 2);
                ctx.fillStyle = colors[1];
                ctx.fillRect(left, top + 1, size, size);
                ctx.fillStyle = colors[core];
                ctx.fillRect(left, top, size, size);
                continue;
            }
            for (let layer = 0; layer < 2; layer++) {
                for (let i = steps; i >= 0; i--) {
                    const f = steps ? i / steps : 0;
                    const w = Math.max(1, Math.round(size * (1 - f))) + (layer ? 0 : 2);
                    ctx.fillStyle =
                        colors[
                            layer ? Math.max(2, core - Math.floor(f * 2)) : heat > 0.7 && p.hot ? 2 : f > 0.82 ? 0 : 1
                        ];
                    ctx.fillRect(
                        Math.round(x + dx * f) - Math.floor(w / 2),
                        Math.round(y + dy * f) - Math.floor(w / 2),
                        w,
                        w,
                    );
                }
            }
        }
        ctx.restore();
    }
}
