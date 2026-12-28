const TAU = Math.PI * 2;
const WHITE = '#fffbe9';
const GOLD = '#ffba31';
const BLUE = '#63e8ff';
const RED = '#ff8852';

// Reproject the short world-space foot path with the current camera so
// moving the camera itself never draws a kick. Each slot belongs to one seat.
class KickTrace {
    #samples = Array.from({ length: 14 }, () => ({ x: 0, y: 0, z: 0, time: 0 }));
    #count = 0;
    #next = 0;
    #id;
    #foot;
    #heavy;
    #airborne;
    #down;
    #landing = { time: -Infinity };
    #from = {};
    #to = {};

    reset() {
        this.#id = this.#airborne = this.#down = undefined;
        this.#count = 0;
        this.#landing.time = -Infinity;
    }

    sample(body, clock) {
        if (!body || body.demo) {
            this.reset();
            return false;
        }
        const down = body.groundedFall;
        const fall = down && this.#down === false;
        if (fall || (this.#airborne && !body.airborne && !body.recovery)) {
            const contact = this.#landing;
            const a = body.parts[5][0],
                b = body.parts[8][0];
            const point = fall ? body.parts[0][0] : a.y < b.y ? a : b;
            contact.x = point.x;
            contact.z = point.z;
            contact.time = clock;
            contact.fall = fall;
        }
        this.#down = down;
        this.#airborne = body.airborne;
        const { last, phase } = body;
        // Away view rotates points, but does not exchange the foot indices.
        const foot = last?.side === 1 ? 5 : 8;
        if (last?.id !== this.#id || this.#foot !== foot || body.recovery) this.#count = 0;
        this.#id = last?.id;
        this.#foot = foot;
        const buffer = this.#samples;
        const capacity = buffer.length;
        const prev = buffer[(this.#next + capacity - 1) % capacity];
        if (clock - prev.time > 0.12 || clock < prev.time) this.#count = 0;
        if (last && phase > 0.14 && phase < 0.76 && !body.recovery && (this.#count === 0 || clock > prev.time)) {
            const point = body.parts[foot][0];
            const dt = clock - prev.time;
            if (this.#count && Math.hypot(point.x - prev.x, point.y - prev.y, point.z - prev.z) > 0.1 + dt * 17) {
                this.#count = 0;
            }
            const sample = buffer[this.#next];
            sample.x = point.x;
            sample.y = point.y;
            sample.z = point.z;
            sample.time = clock;
            this.#heavy = last.kind === 'heavy';
            this.#next = (this.#next + 1) % capacity;
            this.#count = Math.min(this.#count + 1, capacity);
        }
        return this.#count > 1 || clock - this.#landing.time < 0.31;
    }

    paint(ctx, scene, clock, unit, red) {
        const contact = this.#landing;
        const age = (clock - contact.time) / 0.31;
        if (age >= 0 && age < 1) {
            const p = scene.worldToScreenInto(contact.x, 0.02, contact.z, this.#to);
            const reach = unit * (contact.fall ? 0.58 : 0.34);
            ctx.fillStyle = '#fff1cb';
            ctx.globalAlpha = 0.54 * (1 - age) ** 2;
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
                const dx = (i % 2 ? -1 : 1) * (0.24 + age * (0.5 + (i % 5) * 0.27));
                const dy = -Math.sin(age * Math.PI) * (0.1 + (i % 3) * 0.09);
                const size = reach * (0.045 + age * 0.1);
                ctx.moveTo(p.x + dx * reach + size * 1.6, p.y + dy * reach);
                ctx.ellipse(p.x + dx * reach, p.y + dy * reach, size * 1.6, size, 0, 0, TAU);
            }
            ctx.fill();
        }
        if (this.#count < 2) return;
        const life = this.#heavy ? 0.11 : 0.082;
        const buffer = this.#samples;
        let index = (this.#next + buffer.length - 1) % buffer.length;
        let newer = buffer[index];
        const fade = Math.max(0, 1 - (clock - newer.time) / life);
        let from = scene.worldToScreenInto(newer.x, newer.y, newer.z, this.#from),
            to = this.#to;
        ctx.lineCap = 'round';
        for (let i = 1; i < this.#count; i++) {
            index = (index + buffer.length - 1) % buffer.length;
            const older = buffer[index];
            const weight = 1 - (clock - newer.time) / life;
            if (weight <= 0) break;
            scene.worldToScreenInto(older.x, older.y, older.z, to);
            const length = Math.hypot(from.x - to.x, from.y - to.y);
            const speed = length / (unit * (newer.time - older.time));
            if (speed > 1.2) {
                const alpha = fade * weight * Math.min(1, (speed - 1.2) / 3);
                ctx.beginPath();
                ctx.moveTo(from.x, from.y);
                ctx.lineTo(to.x, to.y);
                ctx.globalAlpha = 0.37 * alpha;
                ctx.strokeStyle = red ? RED : BLUE;
                ctx.lineWidth = unit * (this.#heavy ? 0.122 : 0.082) * weight;
                ctx.stroke();
                ctx.globalAlpha = 0.84 * alpha;
                ctx.lineWidth *= 0.27;
                ctx.strokeStyle = WHITE;
                ctx.stroke();
            }
            const swap = from;
            from = to;
            to = swap;
            newer = older;
        }
    }
}

export class StrikeEffects {
    #canvas;
    #ctx;
    #scene;
    #blue = new KickTrace();
    #red = new KickTrace();
    #hits = Array.from({ length: 4 }, () => ({ clock: -Infinity, life: 0 }));
    #cursor = 0;
    #dirty = false;
    #point = {};

    constructor(canvas, scene) {
        this.#canvas = canvas;
        this.#ctx = canvas.getContext('2d');
        this.#scene = scene;
    }
    reset() {
        this.#blue.reset();
        this.#red.reset();
        for (const hit of this.#hits) hit.clock = -Infinity;
        this.#cursor = 0;
        this.#clear();
    }
    hit({ point, kind, speed, broken, ko, red, clock }) {
        const hit = this.#hits[this.#cursor];
        this.#cursor = (this.#cursor + 1) % this.#hits.length;
        hit.x = point.x;
        hit.y = point.y;
        hit.z = point.z;
        hit.clock = clock;
        hit.heavy = kind === 'heavy';
        hit.ko = ko;
        hit.break = broken || ko;
        hit.life = ko ? 0.44 : hit.break ? 0.37 : hit.heavy ? 0.29 : 0.215;
        hit.color = hit.break ? GOLD : red ? RED : BLUE;
        hit.power = Math.max(0, Math.min(1, (speed ?? 4) / 8));
        hit.rotation = clock * 7.4 + (red ? Math.PI : 0);
    }
    #clear() {
        if (!this.#dirty) return;
        this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
        this.#dirty = false;
    }
    paint(frame, reducedMotion) {
        this.#clear();
        const clock = frame.clock;
        const scene = this.#scene;
        if (frame.match?.phase === 'result' || frame.demo) {
            this.reset();
            return;
        }
        let active = false;
        if (reducedMotion) {
            this.#blue.reset();
            this.#red.reset();
        } else {
            const blue = this.#blue.sample(frame.redSeat ? frame.opponent : frame, clock);
            const red = this.#red.sample(frame.redSeat ? frame : frame.opponent, clock);
            active = blue || red;
        }
        for (const hit of this.#hits) {
            if (clock - hit.clock >= (reducedMotion ? 0.155 : hit.life)) hit.clock = -Infinity;
            else if (hit.clock <= clock) active = true;
        }
        if (!active) return;

        const ctx = this.#ctx,
            canvas = this.#canvas;
        const dpr = Math.min(1.6, devicePixelRatio);
        const width = Math.round(scene.width * dpr),
            height = Math.round(scene.height * dpr);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const origin = scene.worldToScreenInto(0, 0, 0, this.#point).x;
        const unit = scene.worldToScreenInto(1, 0, 0, this.#point).x - origin;
        ctx.save();
        ctx.scale(dpr, dpr);
        if (!reducedMotion) {
            this.#blue.paint(ctx, scene, clock, unit, false);
            this.#red.paint(ctx, scene, clock, unit, true);
        }
        for (const hit of this.#hits) {
            const t = (clock - hit.clock) / (reducedMotion ? 0.155 : hit.life);
            if (t < 0 || t >= 1) continue;
            const p = scene.worldToScreenInto(hit.x, hit.y, hit.z, this.#point);
            const reach =
                unit * (hit.ko ? 0.7 : hit.break ? 0.58 : hit.heavy ? 0.47 : 0.36) * (0.82 + 0.24 * hit.power);
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.scale(reach, reach);
            this.#impact(ctx, hit, t, reducedMotion);
            ctx.restore();
        }
        ctx.restore();
        this.#dirty = true;
    }
    // Two concentric circular edges join at a sharp tip, like a brush stroke.
    #arc(ctx, radius, start, sweep, width) {
        ctx.beginPath();
        ctx.arc(0, 0, radius, start, start + sweep);
        ctx.arc(
            width * Math.cos(start + sweep),
            width * Math.sin(start + sweep),
            radius - width,
            start + sweep,
            start,
            true,
        );
        ctx.closePath();
        ctx.fill();
    }

    #impact(ctx, hit, t, reduced) {
        const fade = 1 - t;
        const travel = 1 - fade ** 3;
        // The central negative space opens quickly so faces remain legible on head hits.
        const radius = reduced ? 0.36 : 0.18 + 0.62 * travel;
        ctx.rotate(hit.rotation);
        ctx.fillStyle = hit.color;
        ctx.globalAlpha = fade;
        const width = 0.017 + 0.057 * fade;
        this.#arc(ctx, radius, 0.04, 2.6, width);
        this.#arc(ctx, radius, 3, 2.88, width);
        ctx.fillStyle = WHITE;
        this.#arc(ctx, radius - 0.025, 0.44, 1.67, width * 0.5);
        this.#arc(ctx, radius - 0.025, 3.35, 2.14, width * 0.5);
        if (reduced) return;
        if (hit.break) {
            ctx.globalAlpha = fade * fade;
            this.#arc(ctx, radius * 1.3, 0.69, 1.87, 0.03);
            this.#arc(ctx, radius * 1.3, 4.3, 1.34, 0.023);
        }
        const count = hit.ko ? 19 : hit.break ? 16 : hit.heavy ? 12 : 8;
        const offset = 0.04 + 0.48 * travel;
        for (let i = 0; i < count; i++) {
            const step = ((i * 7) % 11) / 11;
            const angle = (TAU * (i + step * 0.42)) / count;
            const tip = 0.38 + step * 0.14 + travel * (0.45 + step * 0.68);
            const tail = offset + step * travel * 0.52;
            const half = (0.027 + 0.056 * (1 - step)) * fade;
            ctx.fillStyle = i % 3 === 1 ? WHITE : hit.color;
            ctx.globalAlpha = fade ** 0.75;
            const x = Math.cos(angle),
                y = Math.sin(angle);
            const mid = tail + 0.23 * (tip - tail);
            ctx.beginPath();
            ctx.moveTo(x * tail, y * tail);
            ctx.lineTo(x * mid - y * half, y * mid + x * half);
            ctx.lineTo(x * tip, y * tip);
            ctx.lineTo(x * mid + y * half, y * mid - x * half);
            ctx.closePath();
            ctx.fill();
        }
    }
}
