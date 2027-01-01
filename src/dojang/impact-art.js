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
    // A small static contact marker for reduced motion.
    static marker(c, h, t) {
        c.globalAlpha = 1 - t;
        c.fillStyle = (h.break || h.counter ? GOLD : h.red ? RED : BLUE)[2];
        this.crescent(c, 0.42, 0, 2.8, 0.068);
        this.crescent(c, 0.42, Math.PI, 2.8, 0.068);
    }
}
