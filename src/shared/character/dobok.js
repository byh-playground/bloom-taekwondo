import { BufferGeometry, Float32BufferAttribute, DynamicDrawUsage, Vector3, Quaternion } from 'three';

// One closed garment. The two trouser openings share the crotch seam;
// each sleeve starts on the actual border of a hole in the torso.
export class DobokGeometry extends BufferGeometry {
    #rings = [];
    #seam;
    #limbs = [];
    #count = 0;
    #indices = [];
    #axis = new Vector3();
    #across = new Vector3();
    #around = new Vector3();
    #turn = new Quaternion();
    #point = new Vector3();
    #center = new Vector3();
    #direction = new Vector3();
    #start = new Vector3();
    #bend = new Vector3();
    #end = new Vector3();
    #incoming = new Vector3();
    #outgoing = new Vector3();
    #circle = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6), Math.sin((i * Math.PI) / 6)]);
    // Canvas paints these ranges in the same depth order as the equipment.
    ranges = [];
    #ring(armholes = false) {
        return Array.from({ length: 12 }, (_, i) => (armholes && i % 6 >= 2 && i % 6 <= 4 ? null : this.#count++));
    }
    #join(a, b, part, skipSides = false) {
        const start = this.#indices.length;
        for (let i = 0; i < 12; i++) {
            if (skipSides && i % 6 > 0 && i % 6 < 5) continue;
            const j = (i + 1) % 12;
            this.#indices.push(a[i], a[j], b[i], b[i], a[j], b[j]);
        }
        this.ranges.push({ start, end: this.#indices.length, part });
    }
    #cap(ring, part) {
        const start = this.#indices.length;
        for (let i = 1; i < 11; i++) this.#indices.push(ring[0], ring[i], ring[i + 1]);
        this.ranges.push({ start, end: this.#indices.length, part });
    }
    constructor() {
        super();
        // From pelvis to collar. The last ring sits inside the head.
        for (const [part, y, width, depth] of [
            [0, -0.017, 0.131, 0.194],
            [0, 0.058, 0.13, 0.17],
            [1, -0.086, 0.128, 0.175],
            [1, 0.084, 0.134, 0.184],
            [1, 0.162, 0.137, 0.19],
            [1, 0.225, 0.12, 0.169],
            [1, 0.25, 0.099, 0.12],
            [2, -0.092, 0.081, 0.082],
        ]) {
            const i = this.#rings.length;
            const ring = this.#ring(i === 4);
            if (i) this.#join(ring, this.#rings[i - 1].ring, part, i === 4 || i === 5);
            this.#rings.push({ part, y, width, depth, ring });
        }
        this.#cap([...this.#rings.at(-1).ring].reverse(), 2);
        const seam = Array.from({ length: 5 }, () => this.#count++);
        this.#seam = seam;
        for (const index of [3, 6, 9, 12]) {
            const leg = index < 9,
                side = index === 3 || index === 9 ? 1 : -1;
            const at = (row, i) => this.#rings[row].ring[(i + (side === 1 ? 0 : 6)) % 12];
            let border = leg
                ? [...Array.from({ length: 7 }, (_, i) => at(0, i)), ...(side === 1 ? seam : [...seam].reverse())]
                : [
                      at(3, 5),
                      at(3, 4),
                      at(3, 3),
                      at(3, 2),
                      at(3, 1),
                      at(4, 1),
                      at(5, 1),
                      at(5, 2),
                      at(5, 3),
                      at(5, 4),
                      at(5, 5),
                      at(4, 5),
                  ];
            const rings = [];
            for (let i = 0; i < 10; i++) {
                const ring = this.#ring();
                this.#join(border, ring, index + (i > 5 ? 1 : 0));
                rings.push(ring);
                border = ring;
            }
            this.#cap(border, index + 1);
            this.#limbs.push({ index, leg, side, rings });
        }
        this.setIndex(this.#indices);
        this.setAttribute(
            'position',
            new Float32BufferAttribute(new Float32Array(this.#count * 3), 3).setUsage(DynamicDrawUsage),
        );
    }
    #local(i, part, x, y, z) {
        this.#point.set(x, y, z).applyQuaternion(part.quaternion).add(part.position);
        this.attributes.position.setXYZ(i, this.#point.x, this.#point.y, this.#point.z);
    }
    #section(ring, center, direction, radius) {
        this.#turn.setFromUnitVectors(this.#axis, direction);
        this.#across.applyQuaternion(this.#turn);
        this.#axis.copy(direction);
        this.#around.crossVectors(direction, this.#across);
        for (let i = 0; i < 12; i++) {
            const [x, y] = this.#circle[i];
            const p = this.#point
                .copy(center)
                .addScaledVector(this.#across, x * radius)
                .addScaledVector(this.#around, y * radius);
            this.attributes.position.setXYZ(ring[i], p.x, p.y, p.z);
        }
    }
    #shapeLimb(parts, { index, leg, side, rings }, fitCuffs) {
        const base = parts[leg ? 0 : 1],
            upper = parts[index],
            lower = parts[index + 1];
        const a = this.#start
            .set(0, leg ? 0 : 0.19, side * (leg ? 0.1 : 0.19))
            .applyQuaternion(base.quaternion)
            .add(base.position);
        const b = this.#bend
            .set(0, leg ? 0.235 : 0.145, 0)
            .applyQuaternion(upper.quaternion)
            .add(upper.position);
        const c = this.#end
            .set(0, leg ? 0.235 : 0.13, 0)
            .applyQuaternion(lower.quaternion)
            .add(lower.position);
        this.#point
            .set(0, leg ? -0.235 : -0.13, 0)
            .applyQuaternion(lower.quaternion)
            .add(lower.position);
        b.lerp(this.#point, 0.5);
        // Under grip tension the rendered wrist can separate from the lower
        // arm. Finish the same continuous sleeve just inside the moving hand.
        if (fitCuffs) {
            const end = parts[index + 2];
            c.set(0, leg ? -0.066 : -0.032, 0)
                .applyQuaternion(end.quaternion)
                .add(end.position);
        }
        const u = this.#incoming.subVectors(b, a).normalize(),
            v = this.#outgoing.subVectors(c, b).normalize();
        this.#axis.set(0, leg ? -1 : 0, leg ? 0 : side).applyQuaternion(base.quaternion);
        this.#across.set(leg ? side : -0.8 * side, leg ? 0 : -0.6, 0).applyQuaternion(base.quaternion);
        const p = this.#center,
            d = this.#direction;
        this.#section(
            rings[0],
            p
                .copy(a)
                .addScaledVector(this.#axis, leg ? 0.047 : 0.024)
                .addScaledVector(u, 0.034),
            d.copy(this.#axis).lerp(u, 0.42).normalize(),
            leg ? 0.105 : 0.098,
        );
        this.#section(rings[1], p.lerpVectors(a, b, 0.37), u, leg ? 0.112 : 0.092);
        this.#section(rings[2], p.lerpVectors(a, b, 0.62), u, leg ? 0.102 : 0.084);
        // A quadratic fillet through the hinge keeps the fabric tangent continuous.
        const length = leg ? 0.15 : 0.095;
        for (let i = 0; i <= 4; i++) {
            const t = i / 4;
            p.copy(b)
                .addScaledVector(u, -length * (1 - t) ** 2)
                .addScaledVector(v, length * t * t);
            d.lerpVectors(u, v, t);
            if (d.lengthSq() < 1e-6) d.copy(this.#axis);
            this.#section(rings[3 + i], p, d.normalize(), leg ? 0.091 : 0.076);
        }
        this.#section(rings[8], p.lerpVectors(b, c, 0.77), v, leg ? 0.084 : 0.072);
        this.#section(rings[9], c, v, leg ? 0.066 : 0.057);
    }
    pose(parts, fitCuffs = false) {
        for (const { ring, part, y, width, depth } of this.#rings) {
            for (let i = 0; i < 12; i++) {
                if (ring[i] === null) continue;
                const [x, z] = this.#circle[i];
                this.#local(ring[i], parts[part], width * x, y, depth * z);
            }
        }
        for (let i = 0; i < 5; i++)
            this.#local(this.#seam[i], parts[0], (i - 2) * 0.041, -0.092 + 0.009 * (i - 2) ** 2, 0);
        for (const limb of this.#limbs) this.#shapeLimb(parts, limb, fitCuffs);
        this.attributes.position.needsUpdate = true;
        this.computeVertexNormals();
    }
}
