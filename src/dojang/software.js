import { Vector3, Matrix4 } from 'three';

// The orthographic camera, body transforms and ray tests are shared with WebGL.
// Cache simple convex faces per geometry. Rounded edges are approximated by boxes.
function shape(g) {
    const { radiusTop, radiusBottom, height, radialSegments, innerRadius, outerRadius, radius } = g.parameters;
    const v = (...args) => new Vector3(...args);
    const loop = (r, y, n, flat = false) =>
        Array.from({ length: n }, (_, i) => {
            const a = (i * 2 * Math.PI) / n;
            return flat ? v(r * Math.cos(a), r * Math.sin(a), 0) : v(r * Math.sin(a), y, r * Math.cos(a));
        });
    if (g.type === 'RingGeometry' || g.type === 'CircleGeometry') {
        return {
            points: loop(outerRadius ?? radius, 0, 40, true),
            hole: innerRadius ? loop(innerRadius, 0, 40, true) : null,
        };
    }
    if (radiusTop !== undefined) {
        const n = Math.min(24, radialSegments),
            top = loop(radiusTop, height / 2, n),
            base = loop(radiusBottom, -height / 2, n);
        return {
            points: [...top, ...base],
            faces: [...top.map((_, i) => [i + n, ((i + 1) % n) + n, (i + 1) % n, i]), top.map((_, i) => i)],
        };
    }
    g.computeBoundingBox();
    const { min: a, max: b } = g.boundingBox;
    return {
        points: Array.from({ length: 8 }, (_, i) => v(i & 1 ? b.x : a.x, i & 2 ? b.y : a.y, i & 4 ? b.z : a.z)),
        faces: [
            [4, 5, 7, 6],
            [1, 0, 2, 3],
            [2, 6, 7, 3],
            [0, 1, 5, 4],
            [0, 4, 6, 2],
            [5, 1, 3, 7],
        ],
    };
}

export function software(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false }),
        cache = new WeakMap(),
        view = new Matrix4(),
        matrix = new Matrix4();
    let ratio = 1;
    function trace(points) {
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
        ctx.closePath();
    }
    function mesh(m) {
        const g = m.geometry;
        if (!cache.has(g)) cache.set(g, shape(g));
        const data = cache.get(g);
        matrix.multiplyMatrices(view, m.matrixWorld);
        function project(p) {
            const v = p.clone().applyMatrix4(matrix);
            v.x = ((1 + v.x) * canvas.width) / 2;
            v.y = ((1 - v.y) * canvas.height) / 2;
            return v;
        }
        const points = data.points.map(project);
        const color = m.material.color;
        ctx.globalAlpha = m.material.opacity;
        if (m.material.map) {
            const a = points[2],
                b = points[5];
            ctx.drawImage(m.material.map.image, a.x, a.y, b.x - a.x, b.y - a.y);
        } else if (!data.faces) {
            if (m.geometry.type === 'RingGeometry' && matrix.elements[10] >= 0) return;
            ctx.beginPath();
            trace(points);
            if (data.hole) trace(data.hole.map(project));
            ctx.fillStyle = color.getStyle();
            ctx.fill('evenodd');
        } else {
            for (const face of data.faces) {
                const corners = face.map((i) => points[i]);
                const [a, b, c] = corners;
                if ((b.x - a.x) * (c.y - a.y) >= (c.x - a.x) * (b.y - a.y)) continue;
                const normal = data.points[face[1]]
                    .clone()
                    .sub(data.points[face[0]])
                    .cross(data.points[face[2]].clone().sub(data.points[face[0]]))
                    .transformDirection(m.matrixWorld);
                const brightness = 0.71 + 0.42 * normal.y - 0.18 * normal.x + 0.18 * normal.z;
                ctx.fillStyle = color.clone().multiplyScalar(brightness).getStyle();
                ctx.beginPath();
                trace(corners);
                ctx.fill();
                if (g.parameters.radiusTop !== undefined) {
                    ctx.strokeStyle = ctx.fillStyle;
                    ctx.lineWidth = 0.75;
                    ctx.stroke();
                }
            }
        }
        ctx.globalAlpha = 1;
    }
    return {
        setPixelRatio(n) {
            ratio = n;
        },
        setSize(w, h) {
            canvas.width = w * ratio;
            canvas.height = h * ratio;
        },
        render(scene, cam) {
            scene.updateMatrixWorld();
            view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
            ctx.fillStyle = scene.background.getStyle();
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            const groups = [],
                sparks = [];
            for (const m of scene.children) {
                if (!m.visible) continue;
                if (m.isGroup) groups.push(m);
                else if (m.isMesh) {
                    if (m.geometry.type === 'OctahedronGeometry') sparks.push(m);
                    else mesh(m);
                }
            }
            const depth = (m) => m.position.clone().applyMatrix4(view).z;
            groups.sort((a, b) => depth(b) - depth(a));
            for (const group of groups)
                for (const child of group.children) if (child.visible && child.isMesh) mesh(child);
            sparks.forEach(mesh);
        },
    };
}
