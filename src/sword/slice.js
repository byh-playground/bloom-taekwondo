import { Group, Vector2, Vector3 as V, ShapeUtils, Box3 } from 'three';
import { athleteView } from '../dojang/athlete-view.js';

// Reuse the very same posed surfaces as the live athlete. This CPU-only
// template is shared across rounds, never mounted in the rendered scene.
const templateRoot = new Group();
const template = athleteView(templateRoot, 0, 0);
const key = (p) => [p.x, p.y, p.z].map((n) => Math.round(n * 1e5)).join(',');
const branch = (i) => (i < 3 ? -1 : 3 * Math.floor(i / 3));

class Half {
    surfaces = new Map();
    hulls = new Map();

    triangle(material, a, b, c, part) {
        if (!this.surfaces.has(material)) this.surfaces.set(material, []);
        const dst = this.surfaces.get(material);
        if (part !== undefined && !this.hulls.has(part)) this.hulls.set(part, new Set());
        for (const vertex of [a, b, c]) {
            const { p, n } = vertex;
            dst.push(p.x, p.y, p.z, n.x, n.y, n.z);

            if (part !== undefined) this.hulls.get(part).add(p);
        }
    }
    finish() {
        // A vertex on a common ring follows both of its neighboring bones.
        // Both triangles and the new end faces use the same weights.
        const weights = new Map(),
            bones = [];
        for (const [part, set] of this.hulls) {
            const points = [...set],
                center = new Box3().setFromPoints(points).getCenter(new V());
            const index = bones.length;
            bones.push({ part, points, center, index });
            for (const p of points) {
                const id = key(p);
                if (!weights.has(id)) weights.set(id, { point: p, indices: new Set() });
                weights.get(id).indices.add(index);
            }
        }
        const surfaces = [];
        for (const [material, values] of this.surfaces) {
            const ids = new Uint8Array(values.length / 2).fill(255),
                p = new V();
            for (let i = 0; i < values.length; i += 6) {
                const set = weights.get(key(p.fromArray(values, i))).indices;
                let j = 0;
                for (const index of set) if (j < 3) ids[i / 2 + j++] = index;
            }
            surfaces.push({ material, data: new Float32Array(values), ids });
        }
        return { bones, surfaces, weights };
    }
}

// Weld intersection segments into individual contours so a waist cut cannot
// fill the empty space between the torso and an outstretched arm.
class Contours {
    edges = new Map();
    add(a, b) {
        const i = key(a),
            j = key(b);
        if (i === j) return;
        for (const [from, to, p] of [
            [i, j, b],
            [j, i, a],
        ]) {
            if (!this.edges.has(from)) this.edges.set(from, new Map());
            this.edges.get(from).set(to, p);
        }
    }
    cap(halves, normal) {
        const u = new V().crossVectors(normal, Math.abs(normal.y) < 0.8 ? new V(0, 1, 0) : new V(1, 0, 0)).normalize();
        const v = normal.clone().cross(u);
        for (const [first, links] of this.edges) {
            while (links.size) {
                let current = first;
                const loop = [];
                do {
                    const next = this.edges.get(current).entries().next().value;
                    if (!next) break;
                    const [end, p] = next;
                    this.edges.get(current).delete(end);
                    this.edges.get(end).delete(current);
                    loop.push(p);
                    current = end;
                } while (current !== first);
                if (loop.length < 3) continue;
                const indices = ShapeUtils.triangulateShape(
                    loop.map((p) => new Vector2(p.dot(u), p.dot(v))),
                    [],
                );
                for (const side of [0, 1]) {
                    const n = normal.clone().multiplyScalar(side ? -1 : 1);
                    for (const t of indices) {
                        const [a, b, c] = t.map((i) => ({ p: loop[i], n }));
                        halves[side].triangle(-1, a, side ? c : b, side ? b : c);
                    }
                }
            }
        }
    }
}

export class SliceMesh {
    constructor(parts, part, point, normal) {
        this.halves = [new Half(), new Half()];
        this.normal = normal.clone().normalize();
        this.point = point;
        this.limb = branch(part);
        template.update(parts);
        templateRoot.updateMatrixWorld(true);
        if (this.limb >= 0) {
            const anchor = new V().copy(parts[this.limb === 3 || this.limb === 6 ? 0 : 1][0]);
            if (anchor.sub(point).dot(this.normal) > 0) this.normal.negate();
        }
        let index = 0;
        for (const [bone, group] of templateRoot.children.entries()) {
            if (group.isMesh) this.clip(group, index++, 0);
            else for (const mesh of group.children) this.clip(mesh, index++, bone);
        }
    }
    clip(mesh, index, bone) {
        const g = mesh.geometry,
            indices = g.index.array;
        const tags = new Uint8Array(indices.length / 3).fill(bone);
        const active = new Uint8Array(g.attributes.position.count);
        if (g.ranges) {
            for (const range of g.ranges) tags.fill(range.part, range.start / 3, range.end / 3);
            // Keep the shoulder/hip seam with the torso on local limb cuts.
            active.fill(1);
            if (this.limb >= 0)
                for (let i = 0; i < indices.length; i++)
                    if (branch(tags[Math.floor(i / 3)]) !== this.limb) active[indices[i]] = 0;
        } else active.fill(this.limb < 0 || branch(bone) === this.limb ? 1 : 0);
        const vertices = Array.from(active, (enabled, i) => {
            const p = new V().fromBufferAttribute(g.attributes.position, i).applyMatrix4(mesh.matrixWorld);
            const n = new V().fromBufferAttribute(g.attributes.normal, i).transformDirection(mesh.matrixWorld);
            const distance = p.clone().sub(this.point).dot(this.normal);
            return { p, n, d: enabled ? distance : -Math.max(0.001, Math.abs(distance)) };
        });
        const contours = new Contours();
        for (let i = 0; i < indices.length; i += 3) {
            const a = vertices[indices[i]],
                b = vertices[indices[i + 1]],
                c = vertices[indices[i + 2]],
                tag = tags[i / 3];
            const side = Number(a.d > 0);
            if (b.d > 0 === a.d > 0 && c.d > 0 === a.d > 0) {
                this.halves[side].triangle(index, a, b, c, tag);
                continue;
            }
            const polygon = [[], []],
                edges = [];
            let prev = c;
            for (const cur of [a, b, c]) {
                if (prev.d > 0 !== cur.d > 0) {
                    const t = prev.d / (prev.d - cur.d);
                    const cut = { p: prev.p.clone().lerp(cur.p, t), n: prev.n.clone().lerp(cur.n, t).normalize() };
                    edges.push(cut.p);
                    polygon[0].push(cut);
                    polygon[1].push(cut);
                }
                polygon[Number(cur.d > 0)].push(cur);
                prev = cur;
            }
            contours.add(...edges);
            polygon.forEach((poly, k) => {
                for (let j = 2; j < poly.length; j++)
                    this.halves[k].triangle(index, poly[0], poly[j - 1], poly[j], tag);
            });
        }
        contours.cap(this.halves, this.normal);
    }
    pieces() {
        return this.halves.map((h) => h.finish());
    }
}
