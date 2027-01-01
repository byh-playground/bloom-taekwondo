import * as T from 'three';
import { DobokGeometry } from '../shared/character/dobok.js';
import { FilmActor } from './actor.js';

const VICTORY = 0.98;
const CUT = 2.11;
const RED = 0xd72832;
const GOLD = 0xffda34;
const CREAM = 0xfff5d7;
const INK = 0x151933;
const FACE = 0xffba80;

// Everything inside the tube has its own camera and lighting. The medal is
// the exact same object before and after the match cut to the rival's gym.
export class Broadcast {
    #target = new T.WebGLRenderTarget(600, 440);
    #scene = new T.Scene();
    #camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 15);
    #parts;
    #actor;
    #challenger = new T.Group();
    #other;
    #otherParts;
    #otherCloth = new DobokGeometry();
    #flash;
    #cloth = new DobokGeometry();
    #medal = new T.Group();
    #sparkles = new T.InstancedMesh(new T.OctahedronGeometry(1), new T.MeshBasicMaterial({ color: 0xfffcd3 }), 18);
    #pupils = new T.InstancedMesh(new T.SphereGeometry(1, 12, 8), new T.MeshStandardMaterial({ roughness: 0.85 }), 96);
    #studio;
    #school;
    #transform = new T.Object3D();
    #color = new T.Color();

    constructor(parts) {
        this.#camera.position.z = 6;
        this.#parts = parts.map((part) => {
            const clone = part.clone();
            clone.visible = true;
            this.#scene.add(clone);
            return clone;
        });
        for (const eye of this.#parts[2].children) {
            if (eye.userData.whiteSide) eye.position.set(0.177, 0.007, 0.081 * eye.userData.whiteSide);
            if (eye.userData.eyeSide) eye.position.set(0.254, 0.007, 0.081 * eye.userData.eyeSide);
        }
        this.#actor = new FilmActor(this.#parts);
        const green = new T.MeshStandardMaterial({ color: 0x128378 });
        this.#otherParts = this.#parts.map((part) => {
            const item = part.clone();
            for (const child of item.children) {
                if ([0xdc3929, 0xff7054].includes(child.material.color.getHex())) child.material = green;
            }
            this.#challenger.add(item);
            return item;
        });
        this.#other = new FilmActor(this.#otherParts);
        const uniform = new T.Mesh(this.#otherCloth, new T.MeshStandardMaterial({ color: CREAM }));
        uniform.frustumCulled = false;
        this.#challenger.add(uniform);
        this.#scene.add(this.#challenger);
        const cloth = new T.Mesh(this.#cloth, new T.MeshStandardMaterial({ color: CREAM }));
        cloth.frustumCulled = this.#pupils.frustumCulled = this.#sparkles.frustumCulled = false;
        const key = new T.DirectionalLight(0xfff6de, 2.4);
        key.position.set(-3, 4, 4);
        this.#scene.add(
            key,
            new T.HemisphereLight(0xfff9e0, 0xb9b8ec, 1.75),
            cloth,
            this.#medal,
            this.#sparkles,
            this.#pupils,
        );
        this.#studio = Broadcast.#backdrop(false);
        this.#school = Broadcast.#backdrop(true);
        const star = new T.Shape();
        for (let i = 0; i < 10; i++) {
            const angle = (i * Math.PI) / 5,
                r = i % 2 ? 0.39 : 0.87;
            const x = Math.sin(angle) * r,
                y = Math.cos(angle) * r;
            if (i === 0) star.moveTo(x, y);
            else star.lineTo(x, y);
        }
        star.closePath();
        this.#flash = new T.Mesh(new T.ShapeGeometry(star), new T.MeshBasicMaterial({ color: 0xfffa9c }));
        this.#flash.position.set(0.32, 1.27, 0.62);
        this.#scene.add(this.#flash);
        for (const [geometry, color, z] of [
            [new T.CircleGeometry(1, 48), INK, 0],
            [new T.CircleGeometry(0.945, 48), GOLD, 0.02],
            [new T.CircleGeometry(0.86, 48), RED, 0.04],
            [new T.ShapeGeometry(star), GOLD, 0.06],
        ]) {
            const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color }));
            mesh.position.z = z;
            this.#medal.add(mesh);
        }
    }

    dispose() {
        this.#target.dispose();
        this.#studio.dispose();
        this.#school.dispose();
    }
    get texture() {
        return this.#target.texture;
    }

    static #backdrop(school) {
        const canvas = document.createElement('canvas');
        canvas.width = 600;
        canvas.height = 440;
        const g = canvas.getContext('2d');
        if (school) {
            g.fillStyle = '#f4b069';
            g.fillRect(0, 0, 600, 440);
            g.fillStyle = '#a84931';
            for (let i = 0; i < 600; i += 44) g.fillRect(i, 0, 6, 360);
            g.fillStyle = '#643237';
            g.fillRect(0, 0, 600, 126);
            g.fillRect(274, 115, 195, 255);
            g.fillStyle = '#f5d48f';
            g.fillRect(285, 126, 173, 240);
            g.fillStyle = '#256675';
            g.fillRect(293, 133, 157, 230);
            g.fillStyle = '#462730';
            g.fillRect(0, 109, 600, 16);
            g.fillStyle = '#60c7ca';
            g.fillRect(0, 360, 600, 80);
            g.fillStyle = '#24334c';
            g.fillRect(0, 353, 600, 10);
        } else {
            const bg = g.createRadialGradient(288, 210, 0, 288, 210, 355);
            bg.addColorStop(0, '#fe9757');
            bg.addColorStop(1, '#a3134b');
            g.fillStyle = bg;
            g.fillRect(0, 0, 600, 440);
            g.translate(282, 224);
            for (let i = 0; i < 17; i++) {
                g.fillStyle = '#ffe9984a';
                g.beginPath();
                g.moveTo(0, 0);
                g.lineTo(440, 0);
                g.lineTo(440, 76);
                g.fill();
                g.rotate((Math.PI * 2) / 17);
            }
        }
        const texture = new T.CanvasTexture(canvas);
        texture.colorSpace = T.SRGBColorSpace;
        return texture;
    }

    #finish(t) {
        const lift = T.MathUtils.smoothstep(t, 0.03, 0.39);
        const kick = T.MathUtils.smoothstep(t, 0.37, 0.51) - T.MathUtils.smoothstep(t, 0.7, 0.98);
        const fly = T.MathUtils.smoothstep(t, 0.53, 1.03);
        this.#actor.pose({
            x: -0.63,
            y: 0.94,
            yaw: -0.29,
            lean: -0.5 * kick,
            feet: [
                [0.21 + 0.08 * lift + 0.51 * kick, -0.84 + 0.98 * lift + 0.21 * kick, 0.12],
                [-0.03, -0.85, -0.15],
            ],
            footPitch: [1.45 * kick, 0],
            hands: [
                [0.32, 0.32, 0.21],
                [0.38, 0.46, -0.18],
            ],
        });
        this.#other.pose({
            x: 0.54 + fly * 1.28,
            y: 0.93 + Math.sin(fly * Math.PI) * 0.25,
            yaw: -2.84,
            lean: -fly * 1.35,
            nod: -0.31 * fly,
            hands: [
                [0.35, 0.42, 0.24],
                [0.39, 0.54, -0.21],
            ],
        });
        this.#otherCloth.pose(this.#otherParts);
        const impact = Math.max(0, 1 - Math.abs(t - 0.54) / 0.104);
        this.#flash.visible = impact > 0;
        this.#flash.rotation.z = 9 * t;
        this.#flash.scale.setScalar(0.43 * impact);
    }
    #celebrate(t) {
        const lift = T.MathUtils.smoothstep(t, 0.16, 0.65),
            bob = 0.025 * Math.sin(10 * t);
        this.#actor.pose({
            x: -0.15,
            y: 0.95 + bob,
            yaw: -Math.PI / 2,
            nod: 0.28 * (1 - lift) - 0.08,
            roll: 0.09 * Math.sin(t * 6),
            hands: [
                [0.2, 0.04 + 0.78 * lift, 0.47],
                [0.22, 0.08 + 0.68 * lift, -0.52],
            ],
        });
        this.#medal.position.copy(this.#parts[14].position);
        this.#medal.position.y += 0.13;
        this.#medal.position.z += 0.12;
        this.#medal.scale.setScalar(0.29 + 0.038 * Math.sin(lift * Math.PI));
        for (let i = 0; i < this.#sparkles.count; i++) {
            const a = (i / 18) * Math.PI * 2 + 0.42 * t,
                size = 0.012 + 0.027 * (1 + Math.sin(i * 3.5 + 12 * t));
            this.#transform.position.set(Math.cos(a) * 0.96, 1.46 + Math.sin(a) * 0.67, 0.2);
            this.#transform.scale.set(size, size * 1.9, size);
            this.#transform.updateMatrix();
            this.#sparkles.setMatrixAt(i, this.#transform.matrix);
        }
        this.#sparkles.instanceMatrix.needsUpdate = true;
    }

    #oval(x, y, z, w, h, color) {
        const i = this.#pupils.count++;
        this.#transform.position.set(x, y, z);
        this.#transform.scale.set(w, h, w);
        this.#transform.updateMatrix();
        this.#pupils.setMatrixAt(i, this.#transform.matrix);
        this.#pupils.setColorAt(i, this.#color.setHex(color));
    }
    #enroll(t) {
        const wave = Math.sin(9 * t);
        this.#actor.pose({
            x: 1.04,
            y: 0.95,
            yaw: -2.23,
            lean: 0.11 + 0.11 * Math.sin(6 * t),
            headYaw: 0.21,
            nod: 0.24,
            hands: [
                [0.3, 0.13, 0.17],
                [0.14, 0.76, -0.45 - 0.13 * wave],
            ],
        });
        this.#medal.position.set(0.42, 1.92, -0.5);
        this.#medal.scale.setScalar(0.32);
        // A single draw for the whole queue. Pupils shrink into the doorway.
        this.#pupils.count = 0;
        for (let i = 0; i < 8; i++) {
            const x = t * 1.65 - i * 0.52 - 0.31;
            if (x < -2 || x > 0.65) continue;
            const inside = T.MathUtils.smoothstep(x, -0.13, 0.65),
                step = Math.sin(t * 15 + i * 2.5);
            const y = 0.04 + 0.065 * Math.abs(step) + 0.28 * inside;
            const s = (0.88 + (i % 3) * 0.08) * (1 - 0.42 * inside);
            const z = 0.6 - inside * 1.2;
            for (const side of [-1, 1]) {
                this.#oval(x + side * 0.1 * step * s, y + 0.18 * s, z + 0.055 * side, 0.085 * s, 0.19 * s, CREAM);
                this.#oval(
                    x + side * 0.1 * step * s + 0.025,
                    y + 0.053 * s,
                    z + 0.055 * side,
                    0.095 * s,
                    0.06 * s,
                    INK,
                );
            }
            this.#oval(x, y + 0.44 * s, z, 0.168 * s, 0.24 * s, CREAM);
            this.#oval(x, y + 0.38 * s, z, 0.177 * s, 0.04 * s, INK);
            this.#oval(x - 0.105 * step * s, y + 0.5 * s, z + 0.135, 0.065 * s, 0.15 * s, CREAM);
            this.#oval(x, y + 0.79 * s, z, 0.21 * s, 0.215 * s, FACE);
            this.#oval(x - 0.022 * s, y + 0.88 * s, z, 0.216 * s, 0.155 * s, INK);
            this.#oval(x, y + 0.84 * s, z, 0.221 * s, 0.061 * s, RED);
            this.#oval(x + 0.145 * s, y + 0.765 * s, z + 0.112, 0.082 * s, 0.083 * s, CREAM);
            this.#oval(x + 0.19 * s, y + 0.765 * s, z + 0.18, 0.035 * s, 0.036 * s, INK);
        }
        this.#pupils.instanceMatrix.needsUpdate = true;
        this.#pupils.instanceColor.needsUpdate = true;
    }
    paint(renderer, time) {
        const t = T.MathUtils.clamp(time, 0, 3.8);
        const school = t >= CUT;
        this.#scene.background = school ? this.#school : this.#studio;
        this.#pupils.visible = school;
        const fight = t < VICTORY;
        this.#sparkles.visible = !school && !fight;
        this.#medal.visible = !fight;
        this.#challenger.visible = fight;
        this.#flash.visible = false;
        if (school) this.#enroll(t - CUT);
        else if (fight) this.#finish(t);
        else this.#celebrate(t - VICTORY);
        this.#cloth.pose(this.#parts);
        const h = fight ? 2.08 : school ? 2.55 : 1.63,
            w = (h * 15) / 11;
        const camera = this.#camera;
        camera.position.y = fight ? 1 : school ? 1.03 : 1.35;
        camera.left = -w / 2;
        camera.right = w / 2;
        camera.top = h / 2;
        camera.bottom = -h / 2;
        camera.updateProjectionMatrix();
        const previous = renderer.getRenderTarget();
        try {
            renderer.setRenderTarget(this.#target);
            renderer.render(this.#scene, camera);
        } finally {
            renderer.setRenderTarget(previous);
        }
    }
}
