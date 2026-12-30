import * as T from 'three';

const TAU = Math.PI * 2;
function dice(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

// A worn jade stone terrace. The outermost gold leaf ends exactly at the collider.
export function terrace(canvas) {
    canvas.width = canvas.height = 1536;
    const g = canvas.getContext('2d');
    g.translate(768, 768);
    const rand = dice(6371);
    function circle(radius, color, width) {
        g.beginPath();
        g.arc(0, 0, radius, 0, TAU);
        if (width) {
            g.lineWidth = width;
            g.strokeStyle = color;
            g.stroke();
        } else {
            g.fillStyle = color;
            g.fill();
        }
    }
    function polygon(color, ...points) {
        g.beginPath();
        for (const [x, y] of points) g.lineTo(x, y);
        g.closePath();
        g.fillStyle = color;
        g.fill();
    }
    const glaze = g.createLinearGradient(-530, 660, 380, -750);
    glaze.addColorStop(0, '#326671');
    glaze.addColorStop(0.45, '#508c8a');
    glaze.addColorStop(1, '#80b9a3');
    circle(768, glaze);
    g.clip();
    for (let i = 0; i < 1600; i++) {
        const x = rand() * 1560 - 780,
            y = rand() * 1560 - 780;
        const w = rand() ** 3 * 124 + 4;
        polygon(
            rand() > 0.46 ? '#dbffcc09' : '#1838560b',
            [x, y],
            [x + w, y - w * 0.31],
            [x + w * 0.57, y + w * rand() * 0.36],
        );
    }
    // Hairline joints stop short of the engraved central medallion.
    for (let i = 0; i < 24; i++) {
        g.rotate(TAU / 24);
        const start = i % 3 === 0 ? 265 : 495;
        const mid = (start + 692) * 0.5;
        polygon('#1d475a59', [start, 0], [mid, 1], [692, -1], [692, 5]);
        polygon('#daffdf41', [start, 0], [692, 5], [692, 7]);
    }
    for (const r of [265, 495]) {
        circle(r + 2, '#deffdb47', 4);
        circle(r, '#254b5c76', 3);
    }
    circle(232, '#14394e43');
    circle(241, '#ecd490ad', 5);
    circle(219, '#b7dec49c', 2);
    g.save();
    g.rotate(0.44);
    for (const color of ['#f0cf87b8', '#aef5e4a8']) {
        g.beginPath();
        g.arc(0, 0, 157, Math.PI, TAU);
        g.arc(78.5, 0, 78.5, 0, Math.PI);
        g.arc(-78.5, 0, 78.5, 0, Math.PI, true);
        g.fillStyle = color;
        g.fill();
        g.rotate(Math.PI);
    }
    g.restore();
    for (let i = 0; i < 8; i++) {
        g.rotate(TAU / 8);
        polygon('#f1da9f9b', [170, 0], [194, -10], [212, 0], [194, 10]);
    }
    circle(721, '#163c4d', 94);
    circle(715, '#2f6068', 63);
    circle(663, '#ebd094', 5);
    circle(650, '#f2dfa37f', 2);
    for (let i = 0; i < 48; i++) {
        g.rotate(TAU / 48);
        polygon(i % 3 === 0 ? '#173c4d' : '#255660', [688, -42], [741, -46], [741, 46], [688, 42]);
        if (i % 3 !== 0) {
            polygon('#a1bd9f', [715, -44], [719, -29], [715, -19], [711, -29]);
            continue;
        }
        polygon('#f0c572', [695, 0], [715, -39], [736, 0], [715, 39]);
        polygon('#23505a', [704, 0], [715, -24], [726, 0], [715, 24]);
        polygon('#fff0bf', [710, 0], [715, -11], [720, 0], [715, 11]);
    }
    circle(745, '#f9b34b', 6);
    circle(758, '#fff6cb', 20);
    // Tiny sandstone flecks and fractures breaking into the rim.
    for (let i = 0; i < 920; i++) {
        g.rotate(rand());
        const r = rand() ** 0.5 * 768,
            w = 1 + rand() ** 3 * 6;
        polygon(rand() > 0.5 ? '#ffeab657' : '#20364f45', [r, 0], [r + w, 1], [r, w]);
    }
    for (let i = 0; i < 41; i++) {
        g.rotate(0.1 + rand() * 0.14);
        const d = rand() ** 2 * 39 + 4;
        polygon('#34444b', [770, -d * 0.4], [768 - d, d * 0.2], [769, d * 0.4]);
    }
}

// Vertex colours bake warm, angular highlights and cooler atmospheric depth into
// one mesh. Both renderers consume the same triangles, including the grass.
class Facets extends T.Mesh {
    #matrix = new T.Matrix4();
    #planes;
    constructor(points, colors, planes) {
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
        geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
        super(geometry, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
        this.#planes = planes;
    }
    paintFacets(g, view, width, height) {
        const mat = this.#matrix.multiplyMatrices(view, this.matrixWorld);
        for (const face of this.#planes) {
            const { source, pixels } = face;
            for (let j = 0; j < 3; j++) pixels[j].fromArray(source[j]).applyMatrix4(mat);
            face.depth = pixels[0].z + pixels[1].z + pixels[2].z;
        }
        this.#planes.sort((a, b) => b.depth - a.depth);
        g.lineWidth = 0.75;
        for (const { pixels, color } of this.#planes) {
            if (pixels.every((p) => p.y < -1)) continue;
            g.beginPath();
            for (const p of pixels) g.lineTo(((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2);
            g.closePath();
            g.fillStyle = g.strokeStyle = color;
            g.fill();
            g.stroke();
        }
    }
}

export function escarpment() {
    const rand = dice(9407);
    const points = [],
        colors = [],
        planes = [];
    function triangle(a, b, c, tint) {
        const source = [a, b, c];
        for (const p of source) {
            points.push(...p);
            colors.push(tint.r, tint.g, tint.b);
        }
        planes.push({ source, color: tint.getStyle(), pixels: source.map(() => new T.Vector3()) });
    }
    const polar = (a, r, h) => [Math.sin(a) * r, h, Math.cos(a) * r];
    const shade = (hex, factor) => new T.Color(hex).multiplyScalar(factor);
    // Fractured basalt columns overhang a much darker and narrower lower cliff.
    const n = 35;
    const rim = Array.from({ length: n }, (_, i) => ((i + rand() * 0.39) * TAU) / n);
    const fog = new T.Color(0x83a4bc);
    const stone = [0x62566a, 0x47485d, 0x424c62, 0x826a69, 0x655d65, 0x535065];
    for (let i = 0; i < n; i++) {
        const a = rim[i],
            b = rim[(i + 1) % n],
            m = (a + (i === n - 1 ? TAU : 0) + b) * 0.5;
        const lit = 0.86 + Math.sin(m + 0.4) * 0.24;
        const hue = stone[Math.floor(rand() * stone.length)];
        const overhang = 0.94 + rand() * 0.055;
        const waist = 0.81 + rand() * 0.11;
        const shoulder = -0.14 - rand() * 0.35;
        const foot = -0.86 - rand() * 0.58;
        const bands = [
            [1, -0.002, 0xd29f67],
            [1.004, -0.027 - rand() * 0.025, 0x95614b],
            [0.985, -0.076 - rand() * 0.06, hue],
            [overhang, shoulder, hue],
            [waist, foot, 0x363753],
            [0.72 + rand() * 0.14, -1.57 - rand() * 0.23, 0x404061],
            [0.63 + rand() * 0.16, -1.98 - rand() * 0.34, 0x424766],
            [0.58 + rand() * 0.15, -2.81 - rand() * 0.48, 0x3b4965],
            [0.59 + rand() * 0.12, -4.16 - rand() * 0.64, 0x454662],
            [0.58 + rand() * 0.24, -7, 0x455672],
        ];
        let last;
        for (const [r, h, c] of bands) {
            const row = [
                polar(a, r, h),
                polar(m, r + (last ? rand() * 0.022 : 0), h * (0.86 + rand() * 0.25)),
                polar(b, r, h),
            ];
            if (last) {
                for (let j = 0; j < 2; j++) {
                    const tone = shade(c, lit * (0.78 + rand() * 0.51) * (j ? 0.82 : 1.23)).lerp(
                        fog,
                        T.MathUtils.smoothstep(-h, 0.7, 5) * 0.65,
                    );
                    triangle(last[j], last[j + 1], row[j], tone);
                    triangle(row[j], last[j + 1], row[j + 1], tone.clone().multiplyScalar(0.72 + rand() * 0.27));
                }
                const inner = polar(a, r * 0.84, h);
                triangle(last[0], row[0], inner, shade(0x252c46, lit));
                triangle(last[0], inner, polar(a, r * 0.86, last[0][1]), shade(0x282e46, lit));
            }
            last = row;
        }
        // Narrow clumps of windblown sedge cling below the lip.
        if (rand() > 0.54) continue;
        for (let j = 0; j < 12; j++) {
            const u = m + (rand() - 0.5) * 0.09;
            const h = rand() * 0.055 + 0.009;
            const p = polar(u + 0.011, 1 + rand() * 0.045, h);
            p[0] += h * 0.7;
            triangle(
                polar(u - 0.007, 1.005, -0.037),
                polar(u + 0.008, 1.005, -0.042),
                p,
                shade([0x71964b, 0xd8bb50, 0x94b448, 0x457654][j % 4], 0.74 + rand() * 0.57),
            );
        }
    }
    return new Facets(points, colors, planes);
}
