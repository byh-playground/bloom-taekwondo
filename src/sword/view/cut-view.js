import * as T from 'three';

const wound = new T.MeshStandardMaterial({ color: 0x871829, roughness: 0.62, side: T.DoubleSide });
class Surface {
    constructor(root, materials, { data, ids, material }) {
        this.data = data;
        this.ids = ids;
        const geometry = new T.BufferGeometry();
        for (const name of ['position', 'normal'])
            geometry.setAttribute(
                name,
                new T.BufferAttribute(new Float32Array(data.length / 2), 3).setUsage(T.DynamicDrawUsage),
            );
        this.mesh = new T.Mesh(geometry, material < 0 ? wound : materials[material]);
        this.mesh.castShadow = true;
        this.mesh.frustumCulled = false;
        root.add(this.mesh);
    }
    pose(matrices) {
        const { position, normal } = this.mesh.geometry.attributes;
        const p = new T.Vector3(),
            n = new T.Vector3(),
            v = new T.Vector3();
        for (let i = 0; i < position.count; i++) {
            p.setScalar(0);
            n.setScalar(0);
            let count = 0;
            for (let j = 0; j < 3; j++) {
                const id = this.ids[i * 3 + j];
                if (id === 255) break;
                p.add(v.fromArray(this.data, i * 6).applyMatrix4(matrices[id]));
                n.add(v.fromArray(this.data, i * 6 + 3).transformDirection(matrices[id]));
                count++;
            }
            p.divideScalar(count);
            n.normalize();
            position.setXYZ(i, p.x, p.y, p.z);
            normal.setXYZ(i, n.x, n.y, n.z);
        }
        position.needsUpdate = normal.needsUpdate = true;
    }
}

export class CutView {
    root = new T.Group();
    pieces = [];
    constructor(scene, players) {
        this.players = players;
        this.materials = players.map((group) => {
            const list = [];
            group.traverse((obj) => {
                if (obj.isMesh) list.push(obj.material);
            });
            return list;
        });
        scene.add(this.root);
        this.drops = new T.InstancedMesh(
            new T.SphereGeometry(1, 7, 5),
            new T.MeshStandardMaterial({ color: 0x8f1122, roughness: 0.38 }),
            34,
        );
        this.drops.frustumCulled = false;
        this.drops.visible = false;
        scene.add(this.drops);
    }
    begin(cut) {
        for (const surface of this.pieces.flat()) surface.mesh.geometry.dispose();
        this.root.clear();
        this.pieces = [];
        this.drops.visible = !!cut;
        if (!cut) return;
        this.pieces = cut.surfaces.map((side) =>
            side.map((s) => new Surface(this.root, this.materials[cut.victim], s)),
        );
    }
    update(cut) {
        if (!cut) return;
        for (const [i, transforms] of cut.transforms.entries()) {
            const matrices = transforms.map(([position, q, c]) => {
                const matrix = new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().copy(q));
                return matrix.setPosition(
                    new T.Vector3().copy(position).sub(new T.Vector3().copy(c).applyQuaternion(q)),
                );
            });
            for (const surface of this.pieces[i]) surface.pose(matrices);
        }
        this.drops.visible = cut.seconds < 1.6;
        if (!this.drops.visible) return;
        // Short ballistic spray follows the edge velocity and falls onto the mat.
        const p = new T.Vector3(),
            v = new T.Vector3(),
            drop = new T.Object3D();
        for (let i = 0; i < this.drops.count; i++) {
            const t = Math.max(0, cut.seconds - (i % 6) * 0.011);
            v.copy(cut.drive).multiplyScalar(0.6 + ((i * 13) % 29) * 0.096);
            v.addScaledVector(cut.normal, Math.sin(i * 2.4) * 1.15);
            v.y += 0.36 + Math.cos(i * 1.7) * 0.82;
            const landing = (v.y + Math.sqrt(v.y * v.y + 19.62 * Math.max(0, cut.point.y - 0.023))) / 9.81;
            const dt = Math.min(t, landing);
            p.copy(cut.point).addScaledVector(v, dt);
            p.y -= 4.905 * dt * dt;
            drop.position.copy(p);
            const r = (0.009 + 0.004 * (i % 4)) * Math.min(1, t * 40);
            if (t >= landing) {
                drop.position.y = 0.023;
                drop.scale.set(r * 1.7, 0.002, r * 1.4);
                drop.quaternion.identity();
            } else {
                v.y -= 9.81 * t;
                drop.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize());
                drop.scale.set(r, r * 2.35, r);
            }
            drop.updateMatrix();
            this.drops.setMatrixAt(i, drop.matrix);
        }
        this.drops.instanceMatrix.needsUpdate = true;
    }
}
