import { Group, Vector2, Vector3 as V, ShapeUtils, Box3 } from 'three';
import { fighter as athleteView } from '../view/fighter.js';

// Reuse the very same posed surfaces as the live athlete. This CPU-only
// template is shared across rounds, never mounted in the rendered scene.
const templateRoot = new Group();
const template = athleteView(templateRoot, 0, 0);
const key = (p) => [p.x, p.y, p.z].map((n) => Math.round(n * 1e5)).join(',');
const branch = (i) => (i < 3 ? -1 : 3 * Math.floor(i / 3));

class Half {
    surfaces = new Map();
    tags = new Map();
    hulls = new Map();

    triangle(material, a, b, c, part) {
        if (!this.surfaces.has(material)) this.surfaces.set(material, []);
        const dst = this.surfaces.get(material);
        if (!this.tags.has(material)) this.tags.set(material, []);
        this.tags.get(material).push(part ?? 255);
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
                const set = weights.get(key(p.fromArray(values, i)))?.indices;
                if (!set) {
                    // New cap vertices inside an earlier cap have no exterior triangle.
                    let min = Infinity;
                    for (const bone of bones) {
                        const d = bone.center.distanceToSquared(p);
                        if (d < min) {
                            min = d;
                            ids[i / 2] = bone.index;
                        }
                    }
                    continue;
                }
                let j = 0;
                for (const index of set) if (j < 3) ids[i / 2 + j++] = index;
            }
            surfaces.push({
                material,
                data: new Float32Array(values),
                ids,
                tags: new Uint8Array(this.tags.get(material)),
            });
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
    constructor(parts, part, point, normal, previous) {
        this.halves = [new Half(), new Half()];
        this.normal = normal.clone().normalize();
        this.point = point;
        this.limb = branch(part);
        this.part = part;
        template.update(parts);
        templateRoot.updateMatrixWorld(true);
        if (this.limb >= 0) {
            const anchor = new V().copy(parts[this.limb === 3 || this.limb === 6 ? 0 : 1][0]);
            if (anchor.sub(point).dot(this.normal) > 0) this.normal.negate();
        }
        if (previous) {
            this.recut(previous);
            return;
        }
        let index = 0;
        for (const [bone, group] of templateRoot.children.entries()) {
            if (group.isMesh) this.clip(group, index++, 0);
            else for (const mesh of group.children) this.clip(mesh, index++, bone);
        }
    }
    // A bent elbow may put the hand back across the plane. Keep all
    // segments beyond the severed one with the falling piece. Shared
    // rings take the same sign on both sides of each joint.
    armSide(tag) {
        if (branch(tag) !== this.limb) return -1;
        return Math.sign(tag - this.part);
    }
    // Bake the surviving skin at its current pose before the next cut.
    // Rebuilding from the initial athlete would restore a missing limb.
    recut(previous) {
        const fragment = previous.fragments[0],
            transforms = fragment.transforms();
        const v = new V();
        for (const { material, data, ids, tags } of previous.surfaces[0]) {
            const vertices = [];
            const rings = new Map();
            for (let i = 0; i < data.length; i += 6) {
                const p = new V(),
                    n = new V();
                let count = 0;
                for (let j = 0; j < 3; j++) {
                    const id = ids[i / 2 + j];
                    if (id === 255) break;
                    const [position, q, origin] = transforms[id];
                    p.add(v.fromArray(data, i).sub(origin).applyQuaternion(q).add(position));
                    n.add(v.fromArray(data, i + 3).applyQuaternion(q));
                    count++;
                }
                p.divideScalar(count);
                n.normalize();
                const tag = tags[Math.floor(i / 18)];
                const distance = p.clone().sub(this.point).dot(this.normal);
                if (this.limb >= 9) {
                    const k = key(p),
                        side = this.armSide(tag);
                    if (!rings.has(k) || side !== 0) rings.set(k, side);
                }
                vertices.push({
                    p,
                    n,
                    d: this.limb < 0 || branch(tag) === this.limb ? distance : -Math.max(0.001, Math.abs(distance)),
                });
            }
            if (this.limb >= 9)
                for (const vertex of vertices) {
                    const sign = rings.get(key(vertex.p));
                    if (sign) vertex.d = sign * Math.max(0.001, Math.abs(vertex.d));
                }
            const indices = Uint32Array.from(vertices, (_, i) => i);
            this.partition(material, vertices, indices, tags);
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
        if (this.limb >= 9) {
            active.fill(1);
            for (let i = 0; i < indices.length; i++) {
                const side = this.armSide(tags[Math.floor(i / 3)]);
                if (side) active[indices[i]] = 1 + side;
            }
        }
        const vertices = Array.from(active, (enabled, i) => {
            const p = new V().fromBufferAttribute(g.attributes.position, i).applyMatrix4(mesh.matrixWorld);
            const n = new V().fromBufferAttribute(g.attributes.normal, i).transformDirection(mesh.matrixWorld);
            const distance = p.clone().sub(this.point).dot(this.normal);
            return { p, n, d: enabled === 1 ? distance : (enabled - 1) * Math.max(0.001, Math.abs(distance)) };
        });
        this.partition(index, vertices, indices, tags);
    }
    partition(index, vertices, indices, tags) {
        const contours = new Contours();
        for (let i = 0; i < indices.length; i += 3) {
            const a = vertices[indices[i]],
                b = vertices[indices[i + 1]],
                c = vertices[indices[i + 2]],
                tag = tags[i / 3] === 255 ? undefined : tags[i / 3];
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
