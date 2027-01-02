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
    mesh(data, color) {
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position', new T.BufferAttribute(data, 3));
        geometry.computeVertexNormals();
        const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: 0.65 }));
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }
    whole(fruit) {
        const group = new T.Group();
        const skin = new T.Mesh(
            new T.SphereGeometry(fruit.radius, 24, 16),
            new T.MeshStandardMaterial({ color: fruit.skin, roughness: 0.52 }),
        );
        skin.castShadow = true;
        skin.receiveShadow = true;
        group.add(skin);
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
                      group.add(this.mesh(skin, fruit.skin), this.mesh(flesh, fruit.flesh));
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
