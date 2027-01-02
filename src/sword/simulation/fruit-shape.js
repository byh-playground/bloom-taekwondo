import { SphereGeometry, Vector3 as V } from 'three';

// A convex fruit is separated by the actual sweep plane. The same local
// triangles drive both the rendered pieces and their physical convex hulls.
export class FruitShape {
    static cut(radius, point, normal) {
        const source = new SphereGeometry(radius, 24, 16).toNonIndexed();
        const attr = source.attributes.position;
        const sides = [[], []],
            cap = [],
            n = new V().copy(normal).normalize();
        const triangle = (dst, a, b, c) => dst.push(...a.toArray(), ...b.toArray(), ...c.toArray());
        for (let k = 0; k < attr.count; k += 3) {
            const poly = [0, 1, 2].map((i) => new V().fromBufferAttribute(attr, k + i));
            const d = poly.map((p) => p.clone().sub(point).dot(n));
            for (const side of [0, 1]) {
                const clipped = [];
                for (let i = 0; i < 3; i++) {
                    const j = (i + 2) % 3,
                        a = poly[j],
                        b = poly[i];
                    const inside = (x) => (side ? x >= 0 : x < 0);
                    if (inside(d[i]) !== inside(d[j])) {
                        const p = a.clone().lerp(b, d[j] / (d[j] - d[i]));
                        clipped.push(p);
                        if (!side && !cap.some((v) => v.distanceToSquared(p) < 1e-10)) cap.push(p);
                    }
                    if (inside(d[i])) clipped.push(b);
                }
                for (let i = 2; i < clipped.length; i++) triangle(sides[side], clipped[0], clipped[i - 1], clipped[i]);
            }
        }
        source.dispose();
        const center = cap.reduce((a, b) => a.add(b), new V()).divideScalar(cap.length);
        const u = new V().crossVectors(n, Math.abs(n.y) < 0.8 ? new V(0, 1, 0) : new V(1, 0, 0)).normalize();
        const v = n.clone().cross(u);
        cap.sort(
            (a, b) =>
                Math.atan2(a.clone().sub(center).dot(v), a.clone().sub(center).dot(u)) -
                Math.atan2(b.clone().sub(center).dot(v), b.clone().sub(center).dot(u)),
        );
        return sides.map((skin, side) => {
            const flesh = [];
            for (let i = 0; i < cap.length; i++) {
                const a = cap[i],
                    b = cap[(i + 1) % cap.length];
                triangle(flesh, center, side ? b : a, side ? a : b);
            }
            return { skin: new Float32Array(skin), flesh: new Float32Array(flesh) };
        });
    }
}
