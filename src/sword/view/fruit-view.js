import * as T from 'three';
import { FruitShape } from '../simulation/fruit-shape.js';

export class FruitView extends T.Group {
    targetId = null;
    constructor() {
        super();
        this.objects = [];
    }
    clearFruit() {
        for (const obj of this.objects) {
            obj.traverse((mesh) => {
                mesh.geometry?.dispose();
                mesh.material?.dispose();
            });
            obj.removeFromParent();
        }
        this.objects = [];
        this.targetId = null;
        this.split = false;
    }
    skinMaterial(geometry, fruit) {
        const data = geometry.attributes.position;
        const normals = new Float32Array(data.count * 3);
        const colors = new Float32Array(data.count * 3);
        const p = new T.Vector3(),
            light = new T.Color(fruit.skin),
            dark = new T.Color(0x184927),
            shade = new T.Color();
        for (let i = 0; i < data.count; i++) {
            p.fromBufferAttribute(data, i)
                .normalize()
                .toArray(normals, i * 3);
            const stripe = Math.cos(9 * Math.atan2(p.z, p.x) + 0.65 * Math.sin(p.y * 10));
            shade
                .copy(light)
                .lerp(dark, fruit.striped ? Math.max(0, stripe) * 0.9 : 0)
                .toArray(colors, i * 3);
        }
        geometry.setAttribute('normal', new T.BufferAttribute(normals, 3));
        geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
        return new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.52 });
    }
    mesh(data, fruit, skin) {
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position', new T.BufferAttribute(data, 3));
        if (!skin) geometry.computeVertexNormals();
        const material = skin
            ? this.skinMaterial(geometry, fruit)
            : new T.MeshStandardMaterial({ color: fruit.flesh, roughness: 0.55 });
        const mesh = new T.Mesh(geometry, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }
    whole(fruit) {
        const group = new T.Group();
        const geometry = new T.SphereGeometry(fruit.radius, 24, 16);
        const skin = new T.Mesh(geometry, this.skinMaterial(geometry, fruit));
        skin.castShadow = true;
        skin.receiveShadow = true;
        group.add(skin);
        if (fruit.bare) return group;
        const stem = new T.Mesh(
            new T.CylinderGeometry(fruit.radius * 0.035, fruit.radius * 0.065, fruit.radius * 0.21, 8),
            new T.MeshStandardMaterial({ color: 0x68472c }),
        );
        stem.position.set(0, fruit.radius * 1.02, 0);
        stem.rotation.z = -0.18;
        group.add(stem);
        const leaf = new T.Mesh(new T.SphereGeometry(1, 12, 8), new T.MeshStandardMaterial({ color: 0x79a23b }));
        leaf.scale.set(fruit.radius * 0.25, fruit.radius * 0.055, fruit.radius * 0.09);
        leaf.position.set(fruit.radius * 0.16, fruit.radius * 1.08, 0);
        leaf.rotation.z = 0.28;
        group.add(leaf);
        return group;
    }
    update(fruit) {
        if (!fruit) {
            if (this.targetId !== null) this.clearFruit();
            return;
        }
        const split = !!fruit.pieces;
        if (this.targetId !== fruit.id || this.split !== split) {
            this.clearFruit();
            this.targetId = fruit.id;
            this.split = split;
            this.objects = split
                ? FruitShape.cut(fruit.radius, fruit.point, fruit.normal).map(({ skin, flesh }) => {
                      const group = new T.Group();
                      group.add(this.mesh(skin, fruit, true), this.mesh(flesh, fruit, false));
                      return group;
                  })
                : [this.whole(fruit)];
            this.add(...this.objects);
        }
        const poses = split ? fruit.pieces : [fruit.whole];
        this.objects.forEach((obj, i) => {
            obj.position.copy(poses[i][0]);
            obj.quaternion.copy(poses[i][1]);
        });
    }
}
