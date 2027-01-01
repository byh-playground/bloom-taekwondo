import { Vector3, Matrix4 } from 'three';

// The orthographic camera, body transforms and ray tests are shared with WebGL.
// Cache simple convex faces per geometry. Rounded edges are approximated by boxes.

export class CanvasMeshRenderer {
    #canvas;
    #ctx;
    #cache = new WeakMap();
    #cloth = new WeakMap();
    bindGarment(mesh, parts) {
        // The canvas renderer interleaves sections of the same surface with equipment.
        const points = Array.from({ length: mesh.geometry.attributes.position.count }, () => new Vector3());
        this.#cloth.set(mesh, points);
        parts.forEach((part, i) =>
            this.#cloth.set(part, { mesh, points, ranges: mesh.geometry.ranges.filter((r) => r.part === i) }),
        );
    }
    #drawCloth({ mesh, points, ranges }) {
        const { normal } = mesh.geometry.attributes;
        const indices = mesh.geometry.index.array;
        const ctx = this.#ctx;
        const tint = mesh.material.color.clone();
        for (const { start, end } of ranges) {
            for (let i = start; i < end; i += 3) {
                const a = points[indices[i]],
                    b = points[indices[i + 1]],
                    c = points[indices[i + 2]];
                if ((b.x - a.x) * (c.y - a.y) >= (c.x - a.x) * (b.y - a.y)) continue;
                ctx.beginPath();
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
                ctx.lineTo(c.x, c.y);
                ctx.closePath();
                ctx.fillStyle = tint
                    .copy(mesh.material.color)
                    .multiplyScalar(0.86 + 0.2 * normal.getY(indices[i]))
                    .getStyle();
                ctx.strokeStyle = ctx.fillStyle;
                ctx.lineWidth = 0.8;
                ctx.fill();
                ctx.stroke();
            }
        }
    }
    #view = new Matrix4();
    #matrix = new Matrix4();
    #blinks = new Map();
    #contact = new Vector3();
    #blink(pulse) {
        if (!pulse?.w) return null;
        if (!this.#blinks.has(pulse)) {
            const p = this.#contact.copy(pulse).applyMatrix4(this.#view);
            const x = ((1 + p.x) * this.#canvas.width) / 2;
            const y = ((1 - p.y) * this.#canvas.height) / 2;
            const e = this.#view.elements;
            const unit = (Math.hypot(e[1], e[5], e[9]) * this.#canvas.height) / 2;
            const brush = this.#ctx.createRadialGradient(x, y, unit * 0.05, x, y, unit * 0.3);
            brush.addColorStop(0, `rgba(255, 239, 190, ${0.93 * pulse.w})`);
            brush.addColorStop(1, 'rgba(255, 239, 190, 0)');
            this.#blinks.set(pulse, brush);
        }
        return this.#blinks.get(pulse);
    }
    #ratio = 1;
    constructor(canvas) {
        this.#canvas = canvas;
        this.#ctx = canvas.getContext('2d', { alpha: false });
    }
    #shape(g) {
        const { radiusTop, radiusBottom, height, radialSegments, innerRadius, outerRadius, radius } = g.parameters;
        const v = (...args) => new Vector3(...args);
        const loop = (r, y, n, flat = false) =>
            Array.from({ length: n }, (_, i) => {
                const a = (i * 2 * Math.PI) / n;
                return flat ? v(r * Math.cos(a), r * Math.sin(a), 0) : v(r * Math.sin(a), y, r * Math.cos(a));
            });
        if (g.type === 'RingGeometry' || g.type === 'CircleGeometry') {
            const { thetaStart, thetaLength, thetaSegments } = g.parameters;
            if (g.type === 'RingGeometry' && thetaLength < 2 * Math.PI) {
                const arc = (r) =>
                    Array.from({ length: thetaSegments + 1 }, (_, i) => {
                        const a = thetaStart + (thetaLength * i) / thetaSegments;
                        return v(r * Math.cos(a), r * Math.sin(a), 0);
                    });
                return { points: [...arc(outerRadius), ...arc(innerRadius).reverse()] };
            }
            return {
                points: loop(outerRadius ?? radius, 0, 40, true),
                hole: innerRadius ? loop(innerRadius, 0, 40, true) : null,
            };
        }
        if (g.type === 'LatheGeometry') {
            const n = 10;
            const points = g.parameters.points.flatMap(({ x, y }) => loop(x, y, n));
            const faces = Array.from({ length: points.length - n }, (_, i) => {
                const next = i % n === n - 1 ? i + 1 - n : i + 1;
                return [i, next, next + n, i + n];
            });
            return { points, faces };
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

    #trace(points) {
        this.#ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) this.#ctx.lineTo(points[i].x, points[i].y);
        this.#ctx.closePath();
    }
    #mesh(m) {
        const g = m.geometry;
        const blink = this.#blink(m.material.userData.blink);
        if (!this.#cache.has(g)) this.#cache.set(g, this.#shape(g));
        const data = this.#cache.get(g);
        this.#matrix.multiplyMatrices(this.#view, m.matrixWorld);
        const project = (p) => {
            const v = p.clone().applyMatrix4(this.#matrix);
            v.x = ((1 + v.x) * this.#canvas.width) / 2;
            v.y = ((1 - v.y) * this.#canvas.height) / 2;
            return v;
        };
        if (g.type === 'SphereGeometry') {
            // Orthographic projection of a scaled ball is an ellipse.
            const e = this.#matrix.elements;
            const w = this.#canvas.width / 2,
                h = this.#canvas.height / 2;
            const xx = (e[0] ** 2 + e[4] ** 2 + e[8] ** 2) * w * w;
            const yy = (e[1] ** 2 + e[5] ** 2 + e[9] ** 2) * h * h;
            const xy = -(e[0] * e[1] + e[4] * e[5] + e[8] * e[9]) * w * h;
            const delta = Math.hypot(xx - yy, 2 * xy);
            const r = g.parameters.radius;
            this.#ctx.beginPath();
            this.#ctx.ellipse(
                (1 + e[12]) * w,
                (1 - e[13]) * h,
                r * Math.sqrt((xx + yy + delta) / 2),
                r * Math.sqrt(Math.max(0, (xx + yy - delta) / 2)),
                Math.atan2(2 * xy, xx - yy) / 2,
                0,
                2 * Math.PI,
            );
            this.#ctx.fillStyle = m.material.color.getStyle();
            this.#ctx.fill();
            if (blink) {
                this.#ctx.fillStyle = this.#ctx.strokeStyle = blink;
                this.#ctx.fill();
                this.#ctx.lineWidth = this.#ratio * 1.2;
                this.#ctx.stroke();
            }
            return;
        }
        const points = data.points.map(project);
        const color = m.material.color;
        this.#ctx.globalAlpha = m.material.opacity;
        if (m.material.map) {
            const a = points[2],
                b = points[5];
            if (m.userData.groundDecal) {
                // Affine projection keeps rotated footprint decals and wayfinding
                // chevrons attached to the same world positions as the WebGL plane.
                const right = points[3],
                    bottom = points[0];
                this.#ctx.save();
                this.#ctx.transform(right.x - a.x, right.y - a.y, bottom.x - a.x, bottom.y - a.y, a.x, a.y);
                this.#ctx.drawImage(m.material.map.image, 0, 0, 1, 1);
                this.#ctx.restore();
            } else this.#ctx.drawImage(m.material.map.image, a.x, a.y, b.x - a.x, b.y - a.y);
        } else if (!data.faces) {
            if (m.geometry.type === 'RingGeometry' && this.#matrix.elements[10] >= 0) return;
            this.#ctx.beginPath();
            this.#trace(points);
            if (data.hole) this.#trace(data.hole.map(project));
            this.#ctx.fillStyle = color.getStyle();
            this.#ctx.fill('evenodd');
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
                this.#ctx.fillStyle = color.clone().multiplyScalar(brightness).getStyle();
                this.#ctx.beginPath();
                this.#trace(corners);
                this.#ctx.fill();
                if (g.parameters.radiusTop !== undefined || g.type === 'LatheGeometry') {
                    this.#ctx.strokeStyle = this.#ctx.fillStyle;
                    this.#ctx.lineWidth = 0.75;
                    this.#ctx.stroke();
                }
                // Reuse the visible face path so neither the eyes nor an
                // occluding foreground foot are washed out by the highlight.
                if (blink) {
                    this.#ctx.fillStyle = blink;
                    this.#ctx.fill();
                }
            }
        }
        this.#ctx.globalAlpha = 1;
    }
    setPixelRatio(n) {
        this.#ratio = n;
    }
    setSize(w, h) {
        this.#canvas.width = w * this.#ratio;
        this.#canvas.height = h * this.#ratio;
    }
    render(scene, cam) {
        scene.updateMatrixWorld();
        this.#blinks.clear();
        this.#view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this.#ctx.fillStyle = scene.background.getStyle();
        this.#ctx.fillRect(0, 0, this.#canvas.width, this.#canvas.height);
        const groups = [],
            sparks = [];
        for (const m of scene.children) {
            if (!m.visible) continue;
            if (m.isGroup) groups.push(m);
            else if (m.isMesh) {
                if (m.paintFacets) {
                    m.paintFacets(this.#ctx, this.#view, this.#canvas.width, this.#canvas.height);
                } else if (this.#cloth.has(m)) {
                    this.#cloth.get(m).forEach((v, i) => {
                        v.fromBufferAttribute(m.geometry.attributes.position, i).applyMatrix4(this.#view);
                        v.x = ((1 + v.x) * this.#canvas.width) / 2;
                        v.y = ((1 - v.y) * this.#canvas.height) / 2;
                    });
                } else if (m.geometry.type === 'OctahedronGeometry' || !m.material.depthTest) sparks.push(m);
                else this.#mesh(m);
            }
        }
        const depth = (m) => m.position.clone().applyMatrix4(this.#view).z;
        groups.sort((a, b) => depth(b) - depth(a));
        for (const group of groups) {
            if (this.#cloth.has(group)) this.#drawCloth(this.#cloth.get(group));
            for (const child of group.children) {
                if (!child.visible || !child.isMesh) continue;
                // Canvas has no depth buffer. Hide facial details behind the skull.
                if (group.name === 'head' && child.position.z !== 0) {
                    this.#matrix.multiplyMatrices(this.#view, child.matrixWorld);
                    if (this.#matrix.elements[14] > depth(group)) continue;
                }
                if (child.isInstancedMesh)
                    child.paintInstances(this.#ctx, this.#view, this.#canvas.width, this.#canvas.height);
                else this.#mesh(child);
            }
        }
        sparks.forEach((spark) => this.#mesh(spark));
    }
}
