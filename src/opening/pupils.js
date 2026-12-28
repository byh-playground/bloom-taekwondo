import * as T from 'three';
import { FilmActor } from './actor.js';

const WHITE = 0xfff7e1;
const BLUE = 0x1766cb;
const NAVY = 0x182543;
const BELTS = [0xf3a42b, 0x12a79c, 0xff6f40, 0x7a68c0];
const SKIN = [0xffb779, 0xef985a, 0xffc28c, 0xc8794e];

// Reuse the athletes' limb lengths and two-bone IK. One shared skeleton poses
// each child in turn; a fixed pair of instance buffers holds the whole class.
export class Pupils {
    #bones = Array.from({ length: 15 }, () => new T.Object3D());
    #actor = new FilmActor(this.#bones);
    #body;
    #shadows;
    #base = new T.Object3D();
    #piece = new T.Object3D();
    #matrix = new T.Matrix4();
    #paint = new T.Color();
    constructor(world, capacity) {
        this.#body = new T.InstancedMesh(
            new T.SphereGeometry(1, 12, 8),
            new T.MeshStandardMaterial({ roughness: 0.83 }),
            capacity * 40,
        );
        this.#body.castShadow = true;
        this.#shadows = new T.InstancedMesh(
            new T.CircleGeometry(1, 16),
            new T.MeshBasicMaterial({ color: 0x112038, transparent: true, opacity: 0.21, depthWrite: false }),
            capacity,
        );
        this.#body.frustumCulled = this.#shadows.frustumCulled = false;
        this.#body.instanceMatrix.setUsage(T.DynamicDrawUsage);
        this.#shadows.instanceMatrix.setUsage(T.DynamicDrawUsage);
        world.add(this.#body, this.#shadows);
    }
    begin() {
        this.#body.count = this.#shadows.count = 0;
    }
    #oval(bone, color, x, y, z, w, h, d, angle = 0) {
        const mesh = this.#body;
        this.#piece.position.set(x, y, z);
        this.#piece.scale.set(w, h, d);
        this.#piece.rotation.set(0, 0, angle);
        this.#piece.updateMatrix();
        this.#matrix.multiplyMatrices(this.#bones[bone].matrixWorld, this.#piece.matrix);
        mesh.setMatrixAt(mesh.count, this.#matrix);
        mesh.setColorAt(mesh.count, this.#paint.setHex(color));
        mesh.count++;
    }
    add(i, x, z, scale, fall, blink, pose) {
        const belt = BELTS[i % BELTS.length],
            skin = SKIN[(i * 3) % SKIN.length];
        const tilt = Math.sin(fall);
        const base = this.#base;
        base.position.set(x - tilt * scale * 0.62, 0.024, z);
        base.scale.set(scale * (0.5 + 0.46 * tilt), scale * 0.36, 1);
        base.rotation.set(-Math.PI / 2, 0, 0);
        base.updateMatrix();
        this.#shadows.setMatrixAt(this.#shadows.count++, base.matrix);
        base.position.set(x, 0.016 + scale * 0.229 * tilt, z);
        base.rotation.set(0, 0, fall);
        base.scale.setScalar(scale);
        base.updateMatrix();
        this.#actor.pose(pose);
        for (const part of this.#bones) {
            part.updateMatrix();
            part.matrixWorld.multiplyMatrices(base.matrix, part.matrix);
        }
        this.#oval(0, WHITE, 0, -0.02, 0, 0.171, 0.137, 0.223);
        this.#oval(1, WHITE, 0, 0, 0, 0.18, 0.329, 0.224);
        this.#oval(1, BLUE, 0.018, 0.012, 0, 0.187, 0.245, 0.222);
        this.#oval(0, belt, 0, 0.033, 0, 0.194, 0.061, 0.236);
        this.#oval(0, belt, 0.157, -0.057, 0, 0.043, 0.139, 0.065, 0.13);
        this.#oval(2, skin, 0.018, 0, 0, 0.23, 0.213, 0.228);
        this.#oval(2, i % 4 === 1 ? 0x543128 : NAVY, -0.014, 0.104, 0, 0.257, 0.184, 0.251);
        this.#oval(2, BLUE, 0, 0.092, 0, 0.266, 0.072, 0.26);
        if (i % 3 === 1) this.#oval(2, NAVY, -0.104, 0.282, 0, 0.107, 0.105, 0.11);
        for (const side of [1, -1]) {
            const eyeHeight = 1 - 0.93 * blink;
            this.#oval(2, skin, -0.016, -0.021, 0.207 * side, 0.062, 0.073, 0.061);
            this.#oval(2, 0xfffdf4, 0.215, 0.009, 0.092 * side, 0.097, 0.102 * eyeHeight, 0.096);
            this.#oval(
                2,
                0x101628,
                0.292,
                0.015,
                0.092 * side + Math.cos(pose.yaw) * 0.048,
                0.033,
                0.043 * eyeHeight,
                0.033,
            );
            this.#oval(1, WHITE, 0.193, 0.013, 0.05 * side, 0.018, 0.058, 0.02);
            const leg = side === 1 ? 3 : 6,
                arm = leg + 6;
            this.#oval(leg, WHITE, 0, 0, 0, 0.123, 0.31, 0.121);
            this.#oval(leg + 1, WHITE, 0, 0, 0, 0.105, 0.31, 0.107);
            this.#oval(leg + 2, BLUE, 0, 0, 0, 0.084, 0.156, 0.091);
            this.#oval(arm, WHITE, 0, 0, 0, 0.105, 0.221, 0.109);
            this.#oval(arm + 1, WHITE, 0, 0, 0, 0.087, 0.212, 0.086);
            this.#oval(arm + 2, BLUE, 0, 0.012, 0, 0.105, 0.122, 0.108);
        }
    }
    end() {
        this.#body.instanceMatrix.needsUpdate = true;
        if (this.#body.instanceColor) this.#body.instanceColor.needsUpdate = true;
        this.#shadows.instanceMatrix.needsUpdate = true;
    }
}
