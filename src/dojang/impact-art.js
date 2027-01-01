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
        const fade = saturate(1 - t / (h.ko ? 0.52 : 0.38));
        if (!fade) return;
        const span = Math.hypot(w, height);
        const shade = c.createRadialGradient(0, 0, height * 0.15, 0, 0, span * 0.62);
        shade.addColorStop(0, '#120b3200');
        shade.addColorStop(1, '#091329');
        c.globalAlpha = fade * (h.ko ? 0.63 : 0.38);
        c.fillStyle = shade;
        c.fillRect(-p.x, -p.y, w, height);
        const count = h.ko ? 39 : 21;
        for (let i = 0; i < count; i++) {
            const angle = ((i + noise(i + 9) * 0.7) * TAU) / count;
            const x = Math.cos(angle),
                y = Math.sin(angle);
            const edge = Math.min((x > 0 ? w - p.x : -p.x) / x, (y > 0 ? height - p.y : -p.y) / y);
            if (edge < height * 0.43) continue;
            const end = edge * (1 - (0.09 + noise(i + 23) * 0.22) * fade);
            const width = height * (0.002 + noise(i + 31) * 0.008);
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
    // A single bright beat reads at playing distance. Its long axis follows
    // the kick, then the centre clears while the surrounding arcs open.
    static snap(c, h, t, accent) {
        const ms = t * h.life * 1000;
        const fade = 1 - saturate((ms - 24) / (h.heavy || h.break ? 65 : 53));
        if (!fade) return;
        c.save();
        const size = (h.head ? 0.68 : 0.83) * (0.58 + 0.42 * fade);
        c.rotate(h.counter ? -0.48 : 0.24);
        c.scale(size, size);
        const glow = c.createRadialGradient(0, 0, 0, 0, 0, 1.16);
        glow.addColorStop(0, WHITE);
        glow.addColorStop(0.34, accent[2] + 'b0');
        glow.addColorStop(1, accent[2] + '00');
        c.globalAlpha = fade * 0.72;
        c.fillStyle = glow;
        c.fillRect(-1.2, -1.2, 2.4, 2.4);
        c.globalAlpha = fade;
        for (const [width, color] of [
            [0.38, accent[0]],
            [0.31, accent[2]],
            [0.21, WHITE],
        ]) {
            c.fillStyle = color;
            c.beginPath();
            c.moveTo(1.22, 0);
            c.quadraticCurveTo(width, width * 0.15, 0, 0.81);
            c.quadraticCurveTo(-width, width * 0.15, -0.96, 0);
            c.quadraticCurveTo(-width, -width * 0.15, 0, -0.81);
            c.quadraticCurveTo(width, -width * 0.15, 1.22, 0);
            c.fill();
            c.scale(0.88, 0.88);
        }
        c.restore();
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
        // The rim opens a little during hit-stop. The fragments accelerate
        // on release, leaving the two contacting silhouettes visible throughout.
        const release = saturate((t - h.hold) / (1 - h.hold));
        const age = t * 0.25 + release * 0.75;
        const travel = 1 - (1 - age) ** 3;
        const fade = 1 - age;
        const gap = h.head ? 0.5 : 0.44;
        if (h.ko && !h.secondary) this.bloom(c, age);
        c.rotate(angle);
        // Long strokes follow the incoming foot. Short chips recoil off the guard.
        const count = h.ko ? 28 : h.break ? 22 : h.heavy || h.counter || h.air ? 17 : 11;
        for (let i = 0; i < count; i++) {
            const k = i * 29 + h.seed;
            const seed = noise(k);
            const back = i % 4 === 3;
            const a = back ? Math.PI + (seed - 0.5) * 2.5 : (i % 2 ? 1 : -1) * (0.17 + seed * 1.25);
            const x = Math.cos(a),
                y = Math.sin(a);
            const speed = 0.45 + noise(k + 1) * 0.92;
            const tail = gap + seed * 0.16 + (back ? 0.55 : 1) * speed * travel;
            const length = (back ? 0.38 : 0.84) * (0.34 + noise(k + 5)) * (1 - travel * 0.56) * fade;
            const width = (i % 4 === 0 ? 0.071 : 0.035) * fade * (0.8 + seed);
            const side = tail + length * 0.27;
            const drop = age * age * 0.41;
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
                const d = gap + 0.24 + (0.42 + speed) * travel;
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
                const r = gap + travel * 0.92,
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
        if (h.push) c.scale(0.84, 1.15);
        const radius = gap + 0.1 + travel * 0.77;
        const spin = (h.red ? -1 : 1) * travel * 0.89;
        c.globalAlpha = fade ** 1.7;
        c.fillStyle = accent[1];
        this.crescent(c, radius, spin - 1.09, 1.94, 0.085 * fade);
        this.crescent(c, radius * 0.92, spin + 2.14, 1.78, 0.058 * fade);
        c.fillStyle = accent[3];
        this.crescent(c, radius + 0.024, spin - 1.15, 1.72, 0.042 * fade);
        this.crescent(c, radius * 0.92 + 0.022, spin + 2.2, 1.5, 0.037 * fade);
        if (h.break) {
            c.fillStyle = GOLD[2];
            for (let i = 0; i < 5; i++) this.crescent(c, radius * 1.36, -spin + (i * TAU) / 5, 0.66, 0.046 * fade);
        }
        c.restore();
        this.snap(c, h, t, accent);
    }
}
