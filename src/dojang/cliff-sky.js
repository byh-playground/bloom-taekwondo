// Static panorama rendered once for the cliff arena's background texture.
export function paintSky(canvas) {
    const w = (canvas.width = 2560);
    const h = (canvas.height = 1100);
    const ctx = canvas.getContext('2d', { alpha: false });
    let seed = 73;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    function poly(color, points) {
        ctx.fillStyle = color;
        ctx.beginPath();
        for (const [x, y] of points) ctx.lineTo(x, y);
        ctx.closePath();
        ctx.fill();
    }
    function wash(y, bottom, colors) {
        const gradient = ctx.createLinearGradient(0, y, 0, bottom);
        colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
        ctx.fillStyle = gradient;
        ctx.fillRect(0, y, w, bottom - y);
    }
    wash(0, h, ['#146898', '#4ab6ca', '#f9d08e', '#fff1b6', '#eda788', '#878cb1']);
    const sunX = 1430;
    const sunY = 332;
    const glow = ctx.createRadialGradient(sunX, sunY, 56, sunX, sunY, 655);
    for (const [r, c] of [
        [0, '#fff795'],
        [0.12, '#ffdf7ce0'],
        [0.37, '#ffae645e'],
        [1, '#ffae6400'],
    ])
        glow.addColorStop(r, c);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffe4';
    ctx.beginPath();
    ctx.arc(sunX, sunY, 57, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 32; i++) {
        const x = rand() * w,
            y = rand() * 275 + 120,
            d = rand() * 320 + 70;
        poly('#fffce552', [
            [x - d, y + 4],
            [x, y - 4],
            [x + d * 0.45, y - 15],
            [x + d * 0.2, y - 5],
            [x + d, y - 11],
        ]);
    }

    function ridge(top, shadow, lit, base) {
        poly(shadow, [...top, [w, base], [0, base]]);
        for (let i = 1; i < top.length; i++) {
            const [x, y] = top[i - 1],
                [u, v] = top[i];
            const facingSun = (v - y) * (sunX - x) > 0;
            const foot = x + (rand() - 0.5) * 130;
            const mid = (Math.max(y, v) + base) / 2;
            const color = facingSun ? lit : '#10284b26';
            poly(color, [
                [x, y],
                [u, v],
                [foot, mid],
                [foot + 45, base],
            ]);
            poly('#fff1be24', [
                [x, y],
                [u, v],
                [foot, mid],
            ]);
        }
    }
    function mist(y, size) {
        for (let i = 0; i < 70; i++) {
            const x = rand() * w,
                level = y + rand() * size;
            const d = (0.45 + rand()) * size;
            poly('#fff2bf70', [
                [x - d * 3, level],
                [x - d, level - d * 0.2],
                [x - d * 0.5, level - d * 0.47],
                [x, level - d * 0.5],
                [x + d * 0.8, level - d * 0.21],
                [x + d * 3, level],
            ]);
        }
        wash(y - size * 0.25, y + size * 1.8, ['#ffddb000', '#ffe3ade6', '#ffc797']);
    }
    const distant = [];
    for (let x = 0; x <= w; x += 40) distant.push([x, 397 + Math.cos(x * 0.011) * 41 + rand() * 54]);
    ridge(distant, '#b89696', '#ffcd92', 610);
    mist(464, 95);
    ridge(
        [
            [0, 444],
            [250, 416],
            [329, 340],
            [409, 372],
            [484, 300],
            [551, 393],
            [602, 370],
            [695, 517],
            [746, 462],
            [802, 447],
            [867, 376],
            [901, 404],
            [939, 393],
            [995, 476],
            [1110, 502],
            [1193, 575],
            [1517, 582],
            [1606, 506],
            [1660, 497],
            [1710, 392],
            [1763, 354],
            [1809, 380],
            [1851, 341],
            [1922, 495],
            [1993, 404],
            [2107, 373],
            [2198, 246],
            [2278, 406],
            [2560, 460],
        ],
        '#766e89',
        '#f2ae7d',
        746,
    );
    mist(537, 120);
    ridge(
        [
            [0, 207],
            [249, 337],
            [364, 501],
            [520, 590],
            [595, 477],
            [624, 438],
            [661, 457],
            [708, 615],
            [820, 709],
            [939, 623],
            [1003, 670],
            [1220, 803],
            [1627, 767],
            [1756, 628],
            [1820, 609],
            [1910, 533],
            [1943, 459],
            [1970, 443],
            [2016, 531],
            [2103, 579],
            [2232, 409],
            [2355, 342],
            [2560, 180],
        ],
        '#415575',
        '#bf7f69',
        911,
    );
    mist(680, 165);
    wash(775, h, ['#ed978400', '#9a91ae', '#44719a']);

    // Windswept branches and clusters of flat, overlapping pine crowns.
    function pine(x, y, scale) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(scale, Math.abs(scale));
        const bark = '#1d2f42';
        poly(bark, [
            [-24, 10],
            [7, -72],
            [-21, -146],
            [18, -201],
            [64, -226],
            [0, -161],
            [26, -78],
            [13, -21],
            [30, 10],
        ]);
        for (const [a, b, u, v, r] of [
            [8, -90, -87, -135, 72],
            [-6, -120, 100, -134, 82],
            [-10, -155, -48, -197, 47],
            [17, -194, 64, -234, 72],
            [64, -216, 127, -209, 54],
        ]) {
            poly(bark, [
                [a, b],
                [u, v],
                [u * 0.64, v + 5],
                [a, b - 13],
            ]);
            for (let j = 0; j < 26; j++) {
                const t = rand() * 2 - 1;
                const px = u + r * t,
                    py = v + r * (t * t * 0.22 - rand() * 0.24);
                const d = r * (0.18 + rand() * 0.21);
                poly(j < 18 ? '#163b43' : '#296051', [
                    [px - d, py],
                    [px - d * 0.45, py - d * 0.35],
                    [px, py - d * 0.65],
                    [px + d, py + 2],
                    [px, py + d * 0.1],
                ]);
            }
        }
        ctx.restore();
    }
    ridge(
        [
            [0, 341],
            [170, 566],
            [315, 605],
            [339, 638],
            [427, 672],
            [474, 833],
            [591, 892],
            [658, 1100],
            [1850, 1100],
            [1987, 940],
            [2077, 751],
            [2114, 738],
            [2147, 654],
            [2254, 641],
            [2400, 479],
            [2560, 463],
        ],
        '#1e344f',
        '#90565a',
        h,
    );
    pine(319, 632, 1.18);
    pine(408, 681, 0.46);
    pine(2210, 655, -0.91);
    pine(2098, 751, -0.52);
}
