// All geometry is in contact radii. The painter sees a confirmed strike, never a predicted collision.
const TAU = 2 * Math.PI;
const BLUE = ['#102e73', '#1578fa', '#39edff', '#cdffff'];
const RED = ['#771739', '#f22d20', '#ff9233', '#fff4bb'];
const GOLD = ['#79233a', '#ff621d', '#ffcc34', '#fff9be'];
const WHITE = '#fffefa';
const saturate = (x) => Math.max(0, Math.min(1, x));
// Stable variation, including repeated paints of a paused frame.
const noise = (i) => {
    const x = Math.imul(i ^ 0x9e3779b9, 0x21f0aaad);
    return (Math.imul(x ^ (x >>> 15), 0x735a2d97) >>> 0) / 4294967296;
};

export class ImpactArt {
    static focus(c, h, t, p, w, height) {
        const fade = saturate(1 - t / (h.ko ? 0.72 : 0.46));
        if (!fade) return;
        const span = Math.hypot(w, height);
        const shade = c.createRadialGradient(0, 0, height * 0.15, 0, 0, span * 0.62);
        shade.addColorStop(0, '#120b3200');
        shade.addColorStop(1, '#091329');
        c.globalAlpha = fade * (h.ko ? 0.8 : 0.48);
        c.fillStyle = shade;
        c.fillRect(-p.x, -p.y, w, height);
        const count = h.ko ? 52 : 26;
        for (let i = 0; i < count; i++) {
            const angle = ((i + noise(i + 9) * 0.7) * TAU) / count;
            const x = Math.cos(angle),
                y = Math.sin(angle);
            const edge = Math.min((x > 0 ? w - p.x : -p.x) / x, (y > 0 ? height - p.y : -p.y) / y);
            if (edge < height * 0.43) continue;
            const end = edge * (1 - (0.14 + noise(i + 23) * 0.36) * fade);
            const width = height * (0.002 + noise(i + 31) * 0.012);
            c.globalAlpha = fade * (i % 3 === 0 ? 0.45 : 0.23);
            c.fillStyle = i % 3 === 0 ? '#ffd878' : WHITE;
            c.beginPath();
            c.moveTo(x * end, y * end);
            c.lineTo(x * edge - y * width, y * edge + x * width);
            c.lineTo(x * (edge + width) + y * width, y * (edge + width) - x * width);
            c.fill();
        }
    }

    // A tapered, broken pressure wave, with a broad leading edge and a hairline tail.
    static crescent(c, r, start, sweep, width) {
        const end = start + sweep;
        c.beginPath();
        c.arc(0, 0, r, start, end);
        c.arc(width * Math.cos(end), width * Math.sin(end), r - width, end, start, true);
        c.closePath();
        c.fill();
    }
    static flare(c, r, width) {
        c.beginPath();
        for (let i = 0; i < 4; i++) {
            const x = i === 0 ? 1 : i === 2 ? -1 : 0,
                y = i === 1 ? 1 : i === 3 ? -1 : 0;
            const length = i % 2 ? r * 0.65 : r;
            if (!i) c.moveTo(length, 0);
            c.bezierCurveTo(
                x * width,
                y * width,
                -y * width,
                x * width,
                -y * (i % 2 ? r : r * 0.65),
                x * (i % 2 ? r : r * 0.65),
            );
        }
        c.fill();
    }
    // The five ivory petals of the dojang badge open beyond the contact and scatter on a KO.
    static bloom(c, t) {
        const release = saturate((t - 0.18) / 0.82);
        const open = 1 - (1 - saturate(t * 3)) ** 3;
        c.globalAlpha = saturate(t * 8) * (1 - release) ** 1.5;
        for (let i = 0; i < 5; i++) {
            const angle = (i * TAU) / 5 - Math.PI / 2 + open * 0.28;
            for (let j = 0; j < 3; j++) {
                const a = angle + (j - 1) * (0.15 + 0.24 * release);
                const r = 0.55 + open * (j === 1 ? 0.68 : 0.48) + release * (0.54 + noise(12 * i + j));
                c.save();
                c.translate(Math.cos(a) * r, Math.sin(a) * r + release * release * 0.87);
                c.rotate(a + release * (i % 2 ? -3.6 : 4.1) + 0.28 * (j - 1));
                const size = (j === 1 ? 0.18 : 0.105) * (1 - release * 0.45);
                c.scale(size, size);
                c.fillStyle = '#ffac2a';
                c.beginPath();
                c.moveTo(-1, 0);
                c.bezierCurveTo(0.1, -1.12, 1.07, -0.72, 1, 0);
                c.bezierCurveTo(0.95, 0.64, 0.21, 0.98, -1, 0);
                c.fill();
                c.fillStyle = '#fffbe3';
                c.beginPath();
                c.moveTo(-0.75, 0.02);
                c.bezierCurveTo(0.12, -0.99, 1.04, -0.62, 1, 0);
                c.quadraticCurveTo(0.52, 0.6, -0.75, 0.02);
                c.fill();
                c.restore();
            }
        }
    }
    static paint(c, h, t, angle, reduced) {
        const colors = h.red ? RED : BLUE;
        const accent = h.break || h.counter ? GOLD : colors;
        if (reduced) {
            c.globalAlpha = 1 - t;
            c.fillStyle = accent[2];
            this.crescent(c, 0.42, 0, 2.8, 0.068);
            this.crescent(c, 0.42, Math.PI, 2.8, 0.068);
            return;
        }
        // Hold the split-second silhouette, then let the debris travel independently.
        const hold = h.ko ? 0.105 : h.break ? 0.1 : h.heavy ? 0.085 : 0.052;
        const age = saturate((t - hold) / (1 - hold));
        const travel = 1 - (1 - age) ** 3;
        const flash = saturate(1 - (t * h.life) / (h.ko ? 0.12 : 0.086));
        const fade = 1 - age;
        if (h.ko) this.bloom(c, t);
        c.rotate(angle);
        if (flash > 0) {
            const glow = c.createRadialGradient(0, 0, 0, 0, 0, 1.25);
            glow.addColorStop(0, WHITE);
            glow.addColorStop(0.25, accent[2] + 'cf');
            glow.addColorStop(1, accent[1] + '00');
            c.globalAlpha = flash * 0.78;
            c.fillStyle = glow;
            c.fillRect(-1.25, -1.25, 2.5, 2.5);
        }
        // Fan most shards out along the actual foot velocity. A few kick back off the guard.
        const count = h.ko ? 32 : h.break ? 25 : h.heavy || h.counter ? 19 : 13;
        for (let i = 0; i < count; i++) {
            const k = i * 29 + h.seed;
            const seed = noise(k);
            const a = i % 3 === 0 ? Math.PI + (seed - 0.5) * 3.5 : (i % 2 ? 1 : -1) * (0.12 + seed * 1.52);
            const x = Math.cos(a),
                y = Math.sin(a);
            const speed = 0.55 + noise(k + 1) * 1.12;
            const tail = 0.13 + (0.52 + speed * 0.64) * travel;
            const length = (0.28 + 0.95 * noise(k + 5)) * (1 - travel * 0.56) * fade;
            const width = (i % 4 === 0 ? 0.065 : 0.029) * fade * (0.7 + seed);
            const side = tail + length * 0.27;
            const drop = age * age * 0.94;
            const color = i % 4 === 0 ? colors[1] : i % 3 === 0 ? '#ffbd35' : i % 2 ? WHITE : accent[2];
            c.fillStyle = color;
            c.globalAlpha = saturate(fade * 1.6);
            c.beginPath();
            c.moveTo(tail * x, tail * y + drop);
            c.lineTo(side * x - y * width, side * y + x * width + drop);
            c.lineTo((tail + length) * x, (tail + length) * y + drop);
            c.lineTo(side * x + y * width * 0.56, side * y - x * width * 0.56 + drop);
            c.fill();
            if (i % 2 === 0) {
                const d = 0.46 + (0.6 + speed) * travel;
                const r = (0.017 + seed * 0.026) * fade;
                c.fillStyle = i % 4 ? WHITE : accent[2];
                c.fillRect(d * x - r, d * y + drop - r, 2 * r, 2 * r);
            }
        }
        // Fractures split off the outer rim only when the guard actually gives way.
        if (h.break && age < 0.64) {
            for (let i = 0; i < (h.ko ? 8 : 5); i++) {
                c.save();
                c.rotate(i * 2.4 + 0.56);
                const r = 0.29 + travel * 0.92,
                    bend = (i % 2 ? 1 : -1) * 0.105;
                c.beginPath();
                c.moveTo(r, 0);
                c.lineTo(r + 0.34, bend);
                c.lineTo(r + 0.28, -bend * 0.3);
                c.lineTo(r + 0.48 + noise(i + 71) * 0.47, bend);
                c.globalAlpha = (1 - age / 0.64) ** 1.4;
                c.strokeStyle = GOLD[1];
                c.lineWidth = 0.056;
                c.stroke();
                c.strokeStyle = GOLD[3];
                c.lineWidth = 0.029;
                c.stroke();
                c.restore();
            }
        }
        c.save();
        if (h.push) c.scale(0.55, 1.15);
        const radius = 0.29 + travel * 0.9;
        const spin = (h.red ? -1 : 1) * travel * 0.89;
        c.globalAlpha = fade ** 1.7;
        c.fillStyle = accent[1];
        this.crescent(c, radius, spin - 1.33, 2.36, 0.102 * fade);
        this.crescent(c, radius * 0.92, spin + 1.86, 2.68, 0.077 * fade);
        c.fillStyle = accent[3];
        this.crescent(c, radius + 0.024, spin - 1.41, 1.98, 0.056 * fade);
        this.crescent(c, radius * 0.92 + 0.022, spin + 1.92, 2.1, 0.043 * fade);
        if (h.break) {
            c.fillStyle = GOLD[2];
            for (let i = 0; i < 5; i++) this.crescent(c, radius * 1.36, -spin + (i * TAU) / 5, 0.98, 0.076 * fade);
        }
        c.restore();
        if (flash > 0) {
            c.globalAlpha = flash;
            c.rotate(h.counter ? 0.74 : 0.25);
            const size = (h.head ? 0.66 : 0.88) * (0.34 + 0.66 * flash);
            c.fillStyle = accent[0];
            this.flare(c, 1.06 * size, 0.31 * size);
            c.fillStyle = accent[2];
            this.flare(c, 1.01 * size, 0.26 * size);
            c.fillStyle = WHITE;
            this.flare(c, 0.92 * size, 0.19 * size);
            if (h.counter || h.break) {
                c.rotate(1.27);
                c.fillStyle = GOLD[2];
                this.flare(c, 1.26 * size, 0.145 * size);
                c.fillStyle = WHITE;
                this.flare(c, 1.16 * size, 0.092 * size);
            }
        }
    }
}
