import { Vector3 } from 'three';
import { CLIPS } from '../clips.js';

// World-space samples keep the brush on the kicking foot even while the camera punches in.
const TAU = Math.PI * 2;
const SKY = ['#1161df', '#39dfff', '#c0fbff'];
const FIRE = ['#e43321', '#ff892d', '#ffebb0'];
const SWEEP = { lifeMs: 70, shin: 0.81 };
const THRUST = { lifeMs: 68, shin: 0.53 };
const CHOP = { lifeMs: 64, shin: 0.6 };
const CONTACT_MS = 30;
const HALF_SHIN = 0.235; // RigPose and DobokGeometry place knee/ankle on the shin's local Y axis.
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
    #samples = Array.from({ length: 20 }, () => ({
        boot: new Vector3(),
        knee: new Vector3(),
        ankle: new Vector3(),
        time: 0,
    }));
    #path = Array.from({ length: 21 }, () => ({ x: 0, y: 0, knee: {}, ankle: {}, nx: 0, ny: 0, d: 0 }));
    #count = 0;
    #next = 0;
    #id;
    #foot;
    #heavy;
    #contact;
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
        this.#id = this.#airborne = this.#down = this.#step = this.#clock = this.#contact = undefined;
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
        if (last?.id !== this.#id || foot !== this.#foot || rewind) {
            this.#count = 0;
            this.#contact = undefined;
            this.#id = last?.id;
            this.#foot = foot;
            this.#heavy = last?.kind === 'heavy';
            const technique = last?.technique ?? CLIPS.find((clip) => clip.label === last?.label)?.id;
            this.#style = STYLES[technique] ?? THRUST;
        }
        // Leave the chamber clean. A confirmed impact cuts off the stroke,
        // even when a frozen contact pose keeps arriving with a new clock.
        if (last?.hit) this.#contact ??= clock;
        const extending = last && phase >= 0.28 && phase <= 0.72 && !body.recovery;
        if (!extending || (this.#contact !== undefined && (clock - this.#contact) * 1000 >= CONTACT_MS))
            this.#count = 0;
        const buffer = this.#samples;
        const prev = buffer[(this.#next + buffer.length - 1) % buffer.length];
        const dt = clock - prev.time;
        if (dt * 1000 > this.#style.lifeMs) this.#count = 0;
        if (extending && this.#contact === undefined && (!this.#count || dt > 0)) {
            const p = body.parts[foot][0];
            if (this.#count && prev.boot.distanceTo(p) > 0.1 + dt * 17) this.#count = 0;
            const s = buffer[this.#next];
            const [shin, rotation] = body.parts[foot - 1];
            s.boot.copy(p);
            s.knee.set(0, -HALF_SHIN, 0).applyQuaternion(rotation).add(shin);
            s.ankle.set(0, HALF_SHIN, 0).applyQuaternion(rotation).add(shin);
            s.time = clock;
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
            if ((clock - s.time) * 1000 > this.#style.lifeMs) break;
            const q = scene.worldToScreenInto(s.boot.x, s.boot.y, s.boot.z, path[n]);
            if (n) {
                const prev = path[n - 1];
                const ds = Math.hypot(q.x - prev.x, q.y - prev.y);
                if (ds < unit * 0.008) continue;
                // A withdrawing foot can't pull the previous sweep through the target.
                if (n > 1 && (q.x - prev.x) * (prev.x - path[n - 2].x) + (q.y - prev.y) * (prev.y - path[n - 2].y) < 0)
                    break;
                q.d = prev.d + ds;
            } else q.d = 0;
            q.time = s.time;
            scene.worldToScreenInto(s.ankle.x, s.ankle.y, s.ankle.z, q.ankle);
            scene.worldToScreenInto(s.knee.x, s.knee.y, s.knee.z, q.knee);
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
            end.time = b.time;
            for (const joint of ['knee', 'ankle']) {
                end[joint].x = b[joint].x;
                end[joint].y = b[joint].y;
                b[joint].x = (a[joint].x + b[joint].x) * 0.5;
                b[joint].y = (a[joint].y + b[joint].y) * 0.5;
            }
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

    #ribbon(ctx, n, outer, inner, color, opacity) {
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
                const w = curve * (p.edge + (side === 1 ? outer : inner) * p.span);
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
        const tip = this.#path[0],
            tail = this.#path[n - 1];
        const speed = tail.d / (unit * (tip.time - tail.time));
        if (speed < 2.4) return;
        const power = Math.min(1, (speed - 2.4) / 2.8, (tail.d / unit - 0.095) / 0.12);
        const fade = power * (this.#heavy ? 1 : 0.83) * (1 - ((clock - tip.time) * 1000) / this.#style.lifeMs);
        // Span the silhouette swept by the shin, not a fixed-width tube.
        // Side-on rotations reveal more cloth. A thrust viewed end-on stays narrow.
        const side = (tip.knee.x - tip.x) * tip.nx + (tip.knee.y - tip.y) * tip.ny < 0 ? -1 : 1;
        for (let i = 0; i < n; i++) {
            const p = this.#path[i];
            const ankle = (p.ankle.x - p.x) * p.nx + (p.ankle.y - p.y) * p.ny;
            const shin = (p.knee.x - p.ankle.x) * p.nx + (p.knee.y - p.ankle.y) * p.ny;
            const t = p.d / tail.d;
            const taper = this.#style === CHOP ? 0.7 + t : 1.36 - 0.82 * t;
            const reach = Math.max(unit * 0.15, side * (ankle + this.#style.shin * shin));
            // For straight kicks the boot and shin overlap in projection.
            // Leave an exposed, curved leading edge one boot width outside the cloth.
            p.edge = -side * unit * (0.11 + 0.085 * t) * power;
            p.span = side * (unit * 0.16 + reach) * taper * (0.68 + 0.32 * power);
        }
        const cloth = ctx.createLinearGradient(tip.x, tip.y, tail.x, tail.y);
        cloth.addColorStop(0, '#fffbed00');
        cloth.addColorStop(0.22, '#fffef4ff');
        cloth.addColorStop(0.6, '#fff9dfad');
        cloth.addColorStop(1, '#fffbed00');
        const [deep, bright, hot] = red ? FIRE : SKY;
        this.#ribbon(ctx, n, 0, 1, cloth, fade);
        this.#ribbon(ctx, n, 0.24, 0.41, cloth, fade);
        this.#ribbon(ctx, n, -0.14, 0.12, deep, 0.85 * fade);
        this.#ribbon(ctx, n, -0.07, 0.11, bright, fade);
        this.#ribbon(ctx, n, 0.08, 0.16, hot, fade);
        this.#ribbon(ctx, n, -0.3, -0.255, bright, 0.9 * fade);
    }
}
