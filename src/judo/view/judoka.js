import * as T from 'three';
import { athleteView } from '../../shared/character/athlete-view.js';
import { FighterEyes } from '../../shared/character/eyes.js';

const marks = FighterEyes.marks();
const sphere = new T.SphereGeometry(1, 18, 12);
const thread = new T.MeshStandardMaterial({ color: 0x202237, roughness: 0.89 });
const gold = new T.MeshStandardMaterial({ color: 0xe6ae48, roughness: 0.65 });

// A folded edge runs from the nape, over each clavicle and across the chest.
// The bottom follows the pelvis independently when a throw twists the waist.
class Lapel extends T.Mesh {
    constructor(side, material) {
        const geometry = new T.BufferGeometry();
        const indices = [];
        for (let row = 0; row < 6; row++)
            for (let col = 0; col < 2; col++) {
                const i = row * 3 + col;
                indices.push(i, i + 1, i + 3, i + 3, i + 1, i + 4);
            }
        geometry.setIndex(indices);
        geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(63), 3).setUsage(T.DynamicDrawUsage));
        super(geometry, material);
        this.frustumCulled = false;
        this.rows = [
            [-0.1, 0.222, 0, 0, 1],
            [-0.04, 0.25, 0.097, 0, 1],
            [0.065, 0.24, 0.106, 0.65, 0.76],
            [0.128, 0.176, 0.071, 1, 0],
            [0.14, 0.079, 0.015, 1, 0],
            [0.13, -0.032, -0.05, 1, 0],
            [0.112, 0.058, -0.089, 1, 0],
        ].flatMap(([x, y, z, nx, nz], row) =>
            [-1, 0, 1].map((k) => {
                const rise = (k === 0 ? 0.019 : 0.003) + (side === 1 && row === 4 ? 0.012 : 0);
                return new T.Vector3(x + rise * nx - k * 0.027 * nz, y, side * (z + rise * nz + k * 0.027 * nx));
            }),
        );
        this.point = new T.Vector3();
    }
    fit(parts) {
        const attr = this.geometry.attributes.position;
        for (let i = 0; i < this.rows.length; i++) {
            const [p, q] = parts[i < 18 ? 1 : 0];
            const v = this.point.copy(this.rows[i]).applyQuaternion(q).add(p);
            attr.setXYZ(i, v.x, v.y, v.z);
        }
        attr.needsUpdate = true;
        this.geometry.computeVertexNormals();
    }
}

export class Judoka {
    forward = new T.Vector3();
    target = new T.Vector3();
    correction = new T.Quaternion();
    center = new T.Vector3();
    constructor(scene, blue) {
        const view = (this.body = athleteView(scene, blue ? 0x2757b6 : 0xfff6e6, 0x202237, false));
        const head = (this.head = new T.Group());
        scene.add(head);
        head.scale.setScalar(0.8);
        const trim = new T.MeshStandardMaterial({
            color: blue ? 0x4276d3 : 0xfffdf4,
            roughness: 0.86,
            side: T.DoubleSide,
        });
        // Match the pelvic seam even when the chest folds over the hips.
        view.belt.position.y = 0.058;
        view.belt.scale.set(0.88, 1.14, 1.28);
        this.lapels = [];
        for (const side of [-1, 1]) {
            FighterEyes.attach(side, (r, color) => {
                const eye = new T.Mesh(new T.SphereGeometry(r, 18, 12), new T.MeshStandardMaterial({ color }));
                head.add(eye);
                return eye;
            });
            const ear = new T.Mesh(sphere, view.skin);
            ear.scale.set(0.036, 0.043, 0.026);
            ear.position.set(-0.025, 0.034, side * 0.14);
            view.groups[2].add(ear);
            const lapel = new Lapel(side, trim);
            scene.add(lapel);
            this.lapels.push(lapel);
            const tail = new T.Mesh(new T.BoxGeometry(0.025, 0.168, 0.044), thread);
            tail.position.set(0.152, -0.011, side * 0.053);
            tail.rotation.x = -side * 0.57;
            tail.rotation.z = 0.17;
            const stitch = new T.Mesh(new T.BoxGeometry(0.026, 0.012, 0.045), gold);
            stitch.position.y = -0.062;
            tail.add(stitch);
            view.groups[0].add(tail);
        }
        const knot = new T.Mesh(sphere, thread);
        knot.scale.set(0.041, 0.037, 0.054);
        knot.position.set(0.146, 0.056, 0);
        view.groups[0].add(knot);
        this.eyes = new FighterEyes(head, marks);
    }
    reset() {
        this.eyes.reset();
    }
    paint(camera, time, athlete, rival, landed) {
        const { parts } = athlete;
        this.body.update(parts, true);
        for (const lapel of this.lapels) lapel.fit(parts);
        const [p, q] = parts[2];
        const skull = this.body.groups[2];
        this.center.set(0, 0.05, 0).applyQuaternion(q).add(p);
        if (!athlete.down && !landed) {
            // Keep the eyes on the other fighter as the torso leans away.
            this.forward.set(1, 0, 0).applyQuaternion(q);
            this.target.subVectors(rival.parts[2][0], p).normalize();
            this.correction.setFromUnitVectors(this.forward, this.target);
            const turn = Math.min(0.72, 0.52 / Math.max(0.001, this.forward.angleTo(this.target)));
            this.head.quaternion.copy(q).premultiply(this.correction);
            skull.quaternion.slerp(this.head.quaternion, turn);
            skull.position.set(0, -0.05, 0).applyQuaternion(skull.quaternion).add(this.center);
        }
        this.head.quaternion.copy(skull.quaternion);
        this.head.position.copy(this.center);
        this.eyes.paint(camera, time, { recovery: athlete.down || landed ? 'fall' : null }, 1, null);
    }
}
