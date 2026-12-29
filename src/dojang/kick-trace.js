// World-space samples keep the brush on the kicking foot even while the camera punches in.
const TAU = Math.PI * 2;
const SKY = ['#1161df', '#39dfff', '#c0fbff'];
const FIRE = ['#e43321', '#ff892d', '#ffebb0'];
const SWEEP = { life: 0.156, width: 0.106, bend: 0.24 };
const THRUST = { life: 0.11, width: 0.068, bend: 0.025 };
const CHOP = { life: 0.145, width: 0.115, bend: -0.14 };
const STYLES = {
    short: THRUST,
    double: THRUST,
    back: THRUST,
    round: SWEEP,
    pair: SWEEP,
    sidehook: SWEEP,
    narae: SWEEP,
    hook: SWEEP,
    tornado: SWEEP,
    axe: CHOP,
};
const DUST = {
    step: { life: 0.31, radius: 0.49, count: 8 },
    landing: { life: 0.32, radius: 0.53, count: 10 },
    fall: { life: 0.42, radius: 0.87, count: 16 },
};

export class KickTrace {
    #samples = Array.from({ length: 20 }, () => ({ x: 0, y: 0, z: 0, time: 0 }));
    #path = Array.from({ length: 21 }, () => ({ x: 0, y: 0, nx: 0, ny: 0, d: 0 }));
    #count = 0;
    #next = 0;
    #id;
    #foot;
    #heavy;
    #style = THRUST;
    #airborne;
    #down;
    #step;
    #clock;
    #landing = { time: -Infinity, style: DUST.step, x: 0, z: 0 };
    #point = {};
    #slide = {};
    #boot = {};

    reset() {
        this.#id = this.#airborne = this.#down = this.#step = this.#clock = undefined;
        this.#count = 0;
        this.#landing.time = -Infinity;
    }

    sample(body, clock) {
        if (!body || body.demo) {
            this.reset();
            return false;
        }
        const rewind = clock < this.#clock;
        if (rewind || clock - this.#clock > 0.18) {
            this.#count = 0;
            this.#landing.time = -Infinity;
            this.#airborne = this.#down = undefined;
        }
        this.#clock = clock;
        const fall = body.groundedFall && this.#down === false;
        const land = this.#airborne && !body.airborne && !body.recovery;
        const step =
            this.#step !== undefined && body.stepId > this.#step && !rewind && !body.airborne && !body.recovery;
        if (fall || land || step) {
            const a = body.parts[5][0],
                b = body.parts[8][0];
            const p = fall ? body.parts[0][0] : a.y < b.y ? a : b;
            this.#landing.x = p.x;
            this.#landing.z = p.z;
            this.#landing.time = clock;
            this.#slide.startX = body.root[0];
            this.#slide.startZ = body.root[2];
            this.#landing.style = fall ? DUST.fall : land ? DUST.landing : DUST.step;
        }
        this.#slide.x = body.root[0];
        this.#slide.z = body.root[2];
        if (body.stepId !== undefined) this.#step = Math.max(this.#step ?? 0, body.stepId);
        this.#down = body.groundedFall;
        this.#airborne = body.airborne;
        const { last, phase } = body;
        const foot = last?.side === 1 ? 5 : 8;
        if (last?.id !== this.#id || foot !== this.#foot || body.recovery) this.#count = 0;
        this.#id = last?.id;
        this.#foot = foot;
        const buffer = this.#samples;
        const prev = buffer[(this.#next + buffer.length - 1) % buffer.length];
        const dt = clock - prev.time;
        if (dt > this.#style.life) this.#count = 0;
        if (last && phase > 0.14 && phase < 0.76 && !body.recovery && (!this.#count || dt > 0)) {
            const p = body.parts[foot][0];
            if (this.#count && Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z) > 0.1 + dt * 17) this.#count = 0;
            const s = buffer[this.#next];
            s.x = p.x;
            s.y = p.y;
            s.z = p.z;
            s.time = clock;
            this.#heavy = last.kind === 'heavy';
            this.#style = STYLES[last.technique] ?? (this.#heavy ? SWEEP : THRUST);
            this.#next = (this.#next + 1) % buffer.length;
            this.#count = Math.min(this.#count + 1, buffer.length);
        }
        return this.#count > 1 || clock - this.#landing.time < this.#landing.style.life;
    }

    #dust(ctx, scene, clock, unit, red) {
        const { x, z, time, style } = this.#landing;
        const t = (clock - time) / style.life;
        if (t < 0 || t >= 1) return;
        const p = scene.worldToScreenInto(x, 0.02, z, this.#point);
        const r = unit * style.radius;
        const spread = 1 - (1 - t) ** 3;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(r, r);
        if (style === DUST.step) {
            const q = scene.worldToScreenInto(
                x + this.#slide.x - this.#slide.startX,
                0.02,
                z + this.#slide.z - this.#slide.startZ,
                this.#boot,
            );
            const dx = (q.x - p.x) / r,
                dy = (q.y - p.y) / r;
            const side = Math.sign(dx);
            ctx.globalAlpha = Math.sin(t * Math.PI) ** 0.7;
            for (let i = 0; i < 3; i++) {
                const offset = -0.015 - i * 0.098;
                const tail = -side * (0.23 + spread * (i === 1 ? 0.88 : 0.46));
                ctx.fillStyle = i === 1 ? (red ? FIRE[1] : SKY[1]) : '#fffbd9';
                ctx.beginPath();
                ctx.moveTo(tail, offset - 0.08 * i);
                ctx.quadraticCurveTo(0, offset + 0.06, dx * 0.84, offset + dy);
                ctx.quadraticCurveTo(0, offset - 0.064, tail, offset - 0.08 * i);
                ctx.fill();
            }
        }
        ctx.lineWidth = 0.009 + 0.034 * (1 - t) ** 2;
        ctx.strokeStyle = '#fff9da';
        ctx.globalAlpha = 0.89 * (1 - t) ** 2;
        for (let i = 0; i < 2; i++) {
            const radius = 0.16 + spread * (1 - i * 0.3);
            ctx.beginPath();
            ctx.ellipse(0, 0, radius, radius * 0.2, 0, 0.14 + i * Math.PI, 2.95 + i * Math.PI);
            ctx.stroke();
        }
        for (let layer = 0; layer < 2; layer++) {
            ctx.fillStyle = layer ? '#fffce9' : '#f9d99b';
            ctx.globalAlpha = (layer ? 0.91 : 0.44) * (1 - t) ** 1.7;
            ctx.beginPath();
            for (let i = 0; i < style.count; i++) {
                const side = i % 2 ? 1 : -1;
                const seed = ((i * 7) % 17) / 17;
                const dx = side * (0.17 + spread * (0.26 + seed * 0.86));
                const dy = 0.04 * Math.cos(i * 2) - Math.sin(t * Math.PI) * (0.055 + seed * (layer ? 0.31 : 0.14));
                const size = layer ? 0.016 + seed * 0.026 : 0.046 + t * 0.11 + seed * 0.054;
                ctx.moveTo(dx + size * 1.38, dy);
                ctx.ellipse(dx, dy, size * 1.38, size, 0, 0, TAU);
            }
            ctx.fill();
        }
        ctx.restore();
    }

    // Walk the projected polyline by distance so irregular frame intervals do not bunch up the brush.
    #project(scene, clock, unit) {
        const path = this.#path,
            buffer = this.#samples;
        let n = 0;
        for (let i = 0; i < this.#count; i++) {
            const s = buffer[(this.#next + buffer.length - 1 - i) % buffer.length];
            if (clock - s.time >= this.#style.life) break;
            const q = scene.worldToScreenInto(s.x, s.y, s.z, path[n]);
            if (n) {
                const prev = path[n - 1];
                const ds = Math.hypot(q.x - prev.x, q.y - prev.y);
                if (ds < unit * 0.008) continue;
                q.d = prev.d + ds;
            } else q.d = 0;
            n++;
        }
        if (n < 2 || path[n - 1].d < unit * 0.095) return 0;
        // A two-frame stroke still needs one pressure point between its tapered ends.
        if (n === 2) {
            const a = path[0],
                b = path[1],
                end = path[2];
            end.x = b.x;
            end.y = b.y;
            end.d = b.d;
            b.x = (a.x + b.x) / 2;
            b.y = (a.y + b.y) / 2;
            b.d *= 0.5;
            n++;
        }
        for (let i = 0; i < n; i++) {
            const prev = path[Math.max(0, i - 1)],
                next = path[Math.min(n - 1, i + 1)],
                q = path[i];
            const dx = next.x - prev.x,
                dy = next.y - prev.y;
            const length = Math.max(0.001, Math.hypot(dx, dy));
            q.nx = -dy / length;
            q.ny = dx / length;
        }
        return n;
    }

    #ribbon(ctx, n, width, bend, offset, weight, color, opacity) {
        const path = this.#path,
            distance = path[n - 1].d;
        ctx.fillStyle = color;
        ctx.globalAlpha = opacity;
        ctx.beginPath();
        for (let side = 1; side >= -1; side -= 2) {
            let x = 0,
                y = 0;
            for (let j = 0; j < n; j++) {
                const p = path[side === 1 ? j : n - 1 - j];
                const t = p.d / distance;
                const curve = 4 * t * (1 - t);
                const w = curve * (bend + width * (offset * (0.52 + t) + side * weight * (1.45 - t)));
                const px = p.x + p.nx * w,
                    py = p.y + p.ny * w;
                if (j === 0) ctx.lineTo(px, py);
                else ctx.quadraticCurveTo(x, y, (x + px) / 2, (y + py) / 2);
                x = px;
                y = py;
            }
            ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
    }

    paint(ctx, scene, clock, unit, red) {
        this.#dust(ctx, scene, clock, unit, red);
        if (this.#count < 2) return;
        const n = this.#project(scene, clock, unit);
        if (!n) return;
        const samples = this.#samples;
        const age = clock - samples[(this.#next + samples.length - 1) % samples.length].time;
        const length = this.#path[n - 1].d;
        const power = Math.min(1, Math.max(0, (length / unit - 0.095) / 0.4));
        const fade = (1 - age / this.#style.life) * power;
        const width = unit * this.#style.width * (this.#heavy ? 1.15 : 0.88) * (0.55 + 0.45 * power);
        const bend = Math.min(length, unit * 0.67) * this.#style.bend;
        const [deep, bright, hot] = red ? FIRE : SKY;
        this.#ribbon(ctx, n, width, bend, 0, 1.28, deep, 0.4 * fade);
        this.#ribbon(ctx, n, width, bend, 0, 0.85, bright, 0.88 * fade);
        this.#ribbon(ctx, n, width, bend, 0.28, 0.36, hot, fade);
        this.#ribbon(ctx, n, width, bend, 0.44, 0.17, '#ffffff', fade);
        this.#ribbon(ctx, n, width, bend, 1.52, 0.115, bright, 0.94 * fade);
        if (this.#heavy || this.#style === SWEEP) this.#ribbon(ctx, n, width, bend, -1.34, 0.09, hot, 0.89 * fade);
    }
}
