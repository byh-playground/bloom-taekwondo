import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Bake each rigid prop into one vertex-coloured mesh. Only the TV image needs
// a separate material, so changing shots never rebuilds the case or its dials.
class Model {
    #parts = [];

    add(geometry, tint, x, y, z, rx = 0, ry = 0, rz = 0) {
        const part = geometry.index ? geometry.toNonIndexed() : geometry;
        const color = new T.Color(tint);
        const colors = new Float32Array(part.attributes.position.count * 3);
        for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
        part.setAttribute('color', new T.BufferAttribute(colors, 3));
        part.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
        this.#parts.push(part);
    }
    box(color, w, h, d, r, ...pose) {
        this.add(r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d), color, ...pose);
    }
    oval(color, x, y, z, ...pose) {
        this.add(new T.SphereGeometry(1, 20, 14).scale(x, y, z), color, ...pose);
    }
    wheel(color, radius, depth, x, y, z) {
        this.add(new T.CylinderGeometry(radius, radius, depth, 40), color, x, y, z, Math.PI / 2);
    }
    finish(name, roughness = 0.74) {
        const group = new T.Group();
        group.name = name;
        const mesh = new T.Mesh(
            mergeGeometries(this.#parts),
            new T.MeshStandardMaterial({ vertexColors: true, roughness }),
        );
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
        return group;
    }
}

export class FilmProps {
    static camera() {
        const m = new Model();
        const ink = 0x172038,
            grey = 0x44546a;
        m.box(ink, 0.47, 0.36, 0.56, 0.045, 0, 0, 0);
        m.box(grey, 0.5, 0.21, 0.35, 0.032, 0, 0.016, 0.035);
        m.box(ink, 0.26, 0.11, 0.29, 0.02, 0, 0.232, 0);
        m.box(0x91d7e6, 0.36, 0.21, 0.025, 0.01, 0, 0, -0.28);
        m.wheel(ink, 0.18, 0.25, 0, 0, 0.35);
        m.wheel(grey, 0.195, 0.075, 0, 0, 0.472);
        m.wheel(ink, 0.167, 0.02, 0, 0, 0.516);
        m.wheel(0x24618a, 0.124, 0.023, 0, 0, 0.53);
        m.wheel(0xbcf4ff, 0.038, 0.01, -0.045, 0.046, 0.548);
        m.box(ink, 0.085, 0.2, 0.085, 0.014, 0, -0.255, 0);
        for (const a of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
            const leg = new T.CylinderGeometry(0.028, 0.019, 1.18, 8);
            leg.rotateZ(0.34).rotateY(a);
            m.add(leg, grey, 0.197 * Math.cos(a), -0.89, -0.197 * Math.sin(a));
        }
        m.oval(0xff3023, 0.047, 0.047, 0.047, 0.13, 0.208, 0.199);
        return m.finish('broadcast-camera');
    }
    static pig() {
        const m = new Model();
        const rose = 0xf97c86,
            blush = 0xff99a3,
            ink = 0x401e35;
        m.oval(rose, 0.18, 0.131, 0.133, -0.009, -0.005, 0);
        m.oval(blush, 0.102, 0.106, 0.116, 0.085, 0.001, 0);
        m.oval(0xfa5b73, 0.039, 0.043, 0.067, 0.184, -0.023, 0);
        m.box(ink, 0.086, 0.008, 0.018, 0.004, -0.03, 0.125, 0, 0, 0, 0.087);
        for (const s of [-1, 1]) {
            m.oval(ink, 0.007, 0.014, 0.009, 0.219, -0.022, s * 0.025);
            m.oval(ink, 0.012, 0.017, 0.013, 0.158, 0.029, s * 0.073);
            m.oval(0xfff8eb, 0.004, 0.005, 0.004, 0.168, 0.036, s * 0.076);
            m.oval(0xe94c6e, 0.013, 0.011, 0.024, 0.134, -0.009, s * 0.1);
            m.oval(rose, 0.029, 0.057, 0.032, 0.087, 0.099, s * 0.076, 0.48 * s, 0, 0.26);
            m.oval(0xc93c5e, 0.011, 0.037, 0.021, 0.11, 0.102, s * 0.079, 0.48 * s, 0, 0.26);
            for (const x of [-0.096, 0.086]) {
                m.box(rose, 0.047, 0.08, 0.043, 0.018, x, -0.111, s * 0.063);
                m.box(0xc93c5e, 0.044, 0.017, 0.042, 0.008, x, -0.149, s * 0.063);
            }
        }
        const curl = new T.CatmullRomCurve3([
            new T.Vector3(-0.174, 0.005, 0),
            new T.Vector3(-0.206, 0.018, 0),
            new T.Vector3(-0.22, 0.047, 0),
            new T.Vector3(-0.197, 0.056, 0),
            new T.Vector3(-0.2, 0.034, 0.012),
            new T.Vector3(-0.236, 0.037, 0.016),
        ]);
        m.add(new T.TubeGeometry(curl, 22, 0.008, 8), rose, 0, 0, 0);
        return m.finish('pig', 0.4);
    }

    static badge() {
        const m = new Model();
        m.wheel(0xb95f20, 0.196, 0.04, 0, 0, -0.007);
        m.wheel(0xffbd3e, 0.2, 0.026, 0, 0, 0.005);
        m.wheel(0x005c63, 0.18, 0.012, 0, 0, 0.02);
        m.add(new T.TorusGeometry(0.184, 0.013, 8, 48), 0xffce58, 0, 0, 0.023);
        for (let i = 0; i < 5; i++) {
            const a = (i * Math.PI * 2) / 5;
            m.oval(0xfffae2, 0.05, 0.075, 0.019, -Math.sin(a) * 0.078, Math.cos(a) * 0.078, 0.031, 0, 0, a);
        }
        m.oval(0xff7317, 0.047, 0.047, 0.021, 0, 0, 0.048);
        return m.finish('badge', 0.46);
    }

    static television(texture) {
        const m = new Model();
        const wood = 0xa35332,
            rim = 0x532d28,
            ink = 0x192033,
            brass = 0xf1ba6d;
        m.box(wood, 1.65, 1.12, 0.58, 0.077, 0, 0, 0);
        m.box(rim, 1.57, 1.045, 0.062, 0.03, 0, 0, 0.262);
        m.box(0xe0a365, 1.535, 1.01, 0.046, 0.022, 0, 0, 0.278);
        m.box(ink, 1.263, 0.952, 0.063, 0.031, -0.12, 0, 0.285);
        m.box(0x43282a, 0.206, 0.952, 0.044, 0.021, 0.63, 0, 0.286);
        for (const y of [0.318, 0.103]) {
            m.wheel(ink, 0.091, 0.046, 0.631, y, 0.315);
            m.wheel(brass, 0.074, 0.038, 0.631, y, 0.343);
            m.wheel(0x342433, 0.061, 0.016, 0.631, y, 0.361);
            m.box(0xf6c377, 0.018, 0.09, 0.016, 0.008, 0.631, y, 0.372, 0, 0, y > 0.2 ? -0.55 : 0.93);
        }
        for (let i = 0; i < 7; i++) m.box(0x1c1722, 0.15, 0.025, 0.01, 0.004, 0.63, -0.107 - i * 0.045, 0.31);
        m.oval(0xff522c, 0.017, 0.017, 0.01, 0.631, -0.042, 0.312);
        m.oval(ink, 0.143, 0.076, 0.112, 0, 0.555, 0);
        for (const side of [-1, 1]) {
            m.box(rim, 0.145, 0.156, 0.39, 0.024, side * 0.596, -0.574, 0, 0, 0, side * 0.16);
            m.add(new T.CylinderGeometry(0.009, 0.015, 0.56, 10), 0xaab7be, 0.195 * side, 0.816, 0, 0, 0, -0.65 * side);
            m.oval(ink, 0.026, 0.026, 0.026, 0.365 * side, 1.039, 0);
        }
        const tv = m.finish('television');
        const screen = new T.Mesh(
            new T.PlaneGeometry(1.2, 0.88),
            new T.MeshBasicMaterial({ map: texture, toneMapped: false }),
        );
        screen.position.set(-0.12, 0, 0.32);
        screen.name = 'screen';
        tv.add(screen);
        return tv;
    }

    static carton() {
        const m = new Model();
        const kraft = 0xc8894b,
            tape = 0xf2c883;
        m.box(0x945529, 0.85, 0.028, 0.65, 0, 0, 0.014, 0);
        for (const s of [-1, 1]) {
            m.box(kraft, 0.85, 0.57, 0.018, 0, 0, 0.295, 0.316 * s);
            m.box(0xb67137, 0.018, 0.57, 0.614, 0, 0.416 * s, 0.295, 0);
            m.box(tape, 0.105, 0.185, 0.005, 0, 0, 0.102, 0.327 * s);
            m.box(0xd4995c, 0.839, 0.219, 0.015, 0, 0, 0.619, 0.42 * s, s * 1.2);
            m.box(tape, 0.1, 0.208, 0.019, 0, 0, 0.618, 0.42 * s, s * 1.2);
            m.box(0xe3ab69, 0.014, 0.217, 0.604, 0, 0.485 * s, 0.663, 0, 0, 0, -s * 0.69);
        }
        return m.finish('carton');
    }
}
