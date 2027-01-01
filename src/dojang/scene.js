import { DuelResponse } from '../shared/duel-response.js';
import { ChaseView } from './chase-view.js';
import { ReplayCamera } from './replay-camera.js';
import { RingScene } from './ring-scene.js';
import { BoardScene } from './board-scene.js';
import { FighterEyes } from '../shared/character/eyes.js';
import { DobokGeometry } from '../shared/character/dobok.js';
import { CanvasMeshRenderer } from './software.js';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
const TAU = Math.PI * 2;
class SceneGeometry {
    #materials = new Map();
    material(color) {
        return this.#materials.get(color);
    }
    static panorama(map, [zenith, horizon, ground, ...hills]) {
        const C = map.image;
        C.width = 2048;
        C.height = 768;
        const G = C.getContext('2d');
        const SKY = G.createLinearGradient(0, 0, 0, 670);
        SKY.addColorStop(0, zenith);
        SKY.addColorStop(0.46, horizon);
        SKY.addColorStop(1, ground);
        G.fillStyle = SKY;
        G.fillRect(0, 0, 2048, 768);
        function ellipse(x, y, w, h, color) {
            G.fillStyle = color;
            G.beginPath();
            G.ellipse(x, y, w, h, 0, 0, TAU);
            G.fill();
        }
        ellipse(1190, 355, 104, 104, '#fff3bd55');
        ellipse(1190, 355, 87, 87, '#fffbd6');
        for (let i = 0; i < 37; i++) {
            const X = (i * 397) % 2030,
                Y = 212 + ((i * 101) % 198);
            ellipse(X, Y, 26 + (i % 6) * 15, 3 + (i % 4), '#fffce1a8');
        }
        for (const [I, COLOR] of hills.entries()) {
            G.fillStyle = COLOR;
            G.beginPath();
            G.moveTo(0, 768);
            for (let x = 0; x <= 2080; x += 14) {
                const Y =
                    447 +
                    I * 76 +
                    Math.sin(0.014 * x + I * 2) * 59 +
                    Math.cos(0.028 * x + I) * 22 +
                    Math.sin(0.002 * x) * 40;
                G.lineTo(x, Y + Math.sin(x) * 6);
            }
            G.lineTo(2048, 768);
            G.fill();
        }
        for (const X of [610, 1500]) {
            for (let i = 0; i < 4; i++) {
                const Y = 560 - i * 37,
                    W = 90 - 11 * i;
                G.fillStyle = '#505773';
                G.fillRect(X - W * 0.54, Y, W * 1.08, 47);
                G.beginPath();
                G.moveTo(X - W, Y - 8);
                G.quadraticCurveTo(X - W * 0.5, Y + 2, X, Y - 39);
                G.quadraticCurveTo(X + W * 0.5, Y + 2, X + W, Y - 8);
                G.lineTo(X + W * 0.73, Y + 7);
                G.lineTo(X - W * 0.73, Y + 7);
                G.fill();
                for (let j = -2; j <= 2; j++) {
                    G.fillStyle = '#fece84';
                    G.fillRect(X + j * W * 0.17 - 2, Y + 9, 4, 8);
                }
            }
            G.fillStyle = '#505773';
            G.fillRect(X - 2, 381, 4, 49);
        }
        for (let i = 0; i < 9; i++) {
            const X = 825 + i * 26,
                Y = 326 + Math.sin(i) * 25 + i * 4;
            G.strokeStyle = '#715974';
            G.lineWidth = 2;
            G.beginPath();
            G.moveTo(X - 9, Y - 3);
            G.lineTo(X, Y);
            G.lineTo(X + 8, Y - 6);
            G.stroke();
        }
        map.needsUpdate = true;
    }

    mesh(parent, geo, color, x = 0, y = 0, z = 0, cast = false) {
        if (typeof color === 'number' && !this.#materials.has(color)) {
            this.#materials.set(color, new T.MeshStandardMaterial({ color, roughness: 0.83 }));
        }
        const M = new T.Mesh(geo, typeof color === 'number' ? this.#materials.get(color) : color);
        M.position.set(x, y, z);
        M.castShadow = cast;
        M.receiveShadow = true;
        parent.add(M);
        return M;
    }
    box(p, w, h, d, c, x = 0, y = 0, z = 0, r = 0) {
        return this.mesh(p, r ? new RoundedBoxGeometry(w, h, d, 3, r) : new T.BoxGeometry(w, h, d), c, x, y, z, !!r);
    }
    disc(p, a, b, h, n, c, x, y, z) {
        return this.mesh(p, new T.CylinderGeometry(a, b, h, n), c, x, y, z);
    }
    ball(p, r, c, x = 0, y = 0, z = 0) {
        return this.mesh(p, new T.SphereGeometry(r, 14, 10), c, x, y, z, true);
    }
    profile(parent, color, rings) {
        const points = rings.map(([y, radius]) => new T.Vector2(radius, y));
        return this.mesh(parent, new T.LatheGeometry(points, 16), color, 0, 0, 0, true);
    }
    head(parent, skin, team) {
        parent.name = 'head';
        this.ball(parent, 0.192, skin, 0.012, 0.009, 0).scale.set(1, 0.92, 1);
        // A single rounded cap, with the team band following the crown.
        const hair = this.profile(parent, 0x192039, [
            [-0.036, 0.145],
            [-0.012, 0.195],
            [0.03, 0.211],
            [0.085, 0.213],
            [0.126, 0.201],
            [0.169, 0.177],
            [0.205, 0.137],
            [0.231, 0.085],
            [0.243, 0.038],
            [0.246, 0],
        ]);
        hair.name = 'hair';
        hair.position.x = -0.012;
        this.profile(parent, team, [
            [0.057, 0.209],
            [0.064, 0.222],
            [0.078, 0.225],
            [0.109, 0.218],
            [0.12, 0.207],
            [0.121, 0.199],
        ]).position.x = -0.012;
        for (const side of [-1, 1]) {
            this.ball(parent, 0.049, skin, -0.027, -0.029, side * 0.18).scale.set(1, 1.05, 0.72);
            FighterEyes.attach(side, (radius, color) => this.ball(parent, radius, color));
        }
    }
    // Stamped plate: a 2D silhouette extruded along +Z, then turned to face
    // front (+X, face = 1) or back (-X, face = -1) of the torso.
    plate(p, shape, depth, bevel, c, x, face, y = 0, z = 0) {
        const M = this.mesh(
            p,
            new T.ExtrudeGeometry(shape, {
                depth,
                bevelEnabled: true,
                bevelSegments: 2,
                bevelSize: bevel,
                bevelThickness: bevel,
                curveSegments: 5,
            }),
            c,
            x,
            y,
            z,
            true,
        );
        M.rotation.y = (face * Math.PI) / 2;
        return M;
    }
    // Hogu shell silhouettes in the YZ plane (z = width, y = height).
    // The top dips into a V notch where the dobok lapels show through.
    static shellShape() {
        const S = new T.Shape();
        S.moveTo(-0.092, -0.15);
        S.quadraticCurveTo(-0.176, -0.144, -0.184, -0.06);
        S.quadraticCurveTo(-0.189, 0.02, -0.179, 0.086);
        S.quadraticCurveTo(-0.17, 0.142, -0.104, 0.15);
        S.lineTo(-0.088, 0.155);
        S.lineTo(0, 0.06);
        S.lineTo(0.088, 0.155);
        S.lineTo(0.104, 0.15);
        S.quadraticCurveTo(0.17, 0.142, 0.179, 0.086);
        S.quadraticCurveTo(0.189, 0.02, 0.184, -0.06);
        S.quadraticCurveTo(0.176, -0.144, 0.092, -0.15);
        S.closePath();
        return S;
    }
    static lapelShape() {
        const S = new T.Shape();
        S.moveTo(-0.088, 0.166);
        S.lineTo(0, 0.05);
        S.lineTo(0.088, 0.166);
        S.closePath();
        return S;
    }
    static padShape() {
        const S = new T.Shape(),
            W = 0.095,
            TOP = 0.045,
            BOTTOM = -0.125,
            R = 0.026;
        S.moveTo(-W + R, TOP);
        S.lineTo(W - R, TOP);
        S.quadraticCurveTo(W, TOP, W, TOP - R);
        S.lineTo(W, BOTTOM + R);
        S.quadraticCurveTo(W, BOTTOM, W - R, BOTTOM);
        S.lineTo(-W + R, BOTTOM);
        S.quadraticCurveTo(-W, BOTTOM, -W, BOTTOM + R);
        S.lineTo(-W, TOP - R);
        S.quadraticCurveTo(-W, TOP, -W + R, TOP);
        S.closePath();
        return S;
    }
    ring(parent, r, width, color, x, y, z) {
        const M = this.mesh(parent, new T.RingGeometry(r - width, r, 96), color, x, y, z);
        M.rotation.x = -Math.PI / 2;
        return M;
    }
    marker(scene, color) {
        const circle = this.ring(scene, 0.46, 0.027, new T.MeshBasicMaterial({ color }), 0, 0.022, 0);
        const shadow = this.mesh(
            scene,
            new T.CircleGeometry(0.41, 32),
            new T.MeshBasicMaterial({ color: 0x142443, transparent: true, opacity: 0.28 }),
            0,
            0.018,
            0,
        );
        shadow.rotation.x = -Math.PI / 2;
        return { circle, shadow };
    }
}
// Palettes and costume pieces are shared between WebGL and the canvas renderer.
// Only the opponent's visual head group changes. No rig or hit volumes are added.
class TourAppearance {
    static home = {
        sky: ['#69c3db', '#ffe1ab', '#ff9978', '#d2a6a2', '#a28899', '#686e8b', '#405871'],
        mat: [0xf46947, 0x318492, 0x287581, 0x9dd0bf],
    };
    #map;
    #materials;
    #hair;
    #stages;
    #current;
    constructor(builder, head, map, red) {
        this.#map = map;
        this.#materials = TourAppearance.home.mat.map((color) => builder.material(color));
        this.#hair = head.getObjectByName('hair');
        const navy = 0x192039;
        const frames = [];
        const rim = new T.RingGeometry(0.081, 0.099, 24);
        const ink = new T.MeshBasicMaterial({ color: 0x18182a, side: T.DoubleSide });
        const brows = [];
        for (const side of [-1, 1]) {
            const lens = builder.mesh(head, rim, ink, 0.209, 0.007, 0.099 * side);
            lens.rotation.y = Math.PI / 2 - 0.43 * side;
            frames.push(lens, builder.box(head, 0.195, 0.021, 0.02, ink, 0.075, 0.012, side * 0.186));
            const brow = builder.box(head, 0.063, 0.036, 0.144, navy, 0.206, 0.085, side * 0.086, 0.013);
            brow.rotation.x = -0.27 * side;
            brows.push(brow);
        }
        frames.push(builder.box(head, 0.022, 0.018, 0.038, ink, 0.247, 0.027, 0));
        const spikes = [];
        for (const [x, y, tilt] of [
            [-0.136, 0.195, 0.98],
            [-0.05, 0.247, 0.5],
            [0.067, 0.224, -0.21],
        ]) {
            const spike = builder.disc(head, 0.012, 0.104, 0.211, 10, navy, x, y, 0);
            spike.rotation.z = tilt;
            spikes.push(spike);
        }
        const knot = [
            builder.ball(head, 0.091, navy, -0.068, 0.29, 0),
            builder.disc(head, 0.069, 0.077, 0.034, 14, red, -0.068, 0.244, 0),
            builder.box(head, 0.24, 0.054, 0.047, red, -0.309, 0.045, 0, 0.012),
            builder.box(head, 0.188, 0.045, 0.05, red, -0.282, -0.003, 0, 0.012),
        ];
        knot[2].rotation.z = 0.29;
        knot[3].rotation.z = 0.89;
        this.#stages = [
            {
                pieces: frames,
                sky: ['#ffba52', '#ffebae', '#e4854e', '#e2a566', '#c8744c', '#9c5551', '#55354b'],
                mat: [0xf4aa39, 0x547778, 0x4c6b6d, 0xffdfa1],
            },
            {
                pieces: spikes,
                sky: ['#55bbd7', '#bbf5ea', '#70cec9', '#84d6c1', '#57aba5', '#418092', '#26566d'],
                mat: [0x50c7ac, 0x27728a, 0x236780, 0xc1fae4],
            },
            {
                pieces: brows,
                sky: ['#605992', '#efc0c4', '#ce76a3', '#a989b1', '#89679b', '#645383', '#393955'],
                mat: [0xce769b, 0x5b5881, 0x524d76, 0xe2caed],
                cut: 0.84,
            },
            { pieces: knot, ...TourAppearance.home },
        ];
        this.set(null);
    }
    set(stage) {
        if (stage === this.#current) return;
        const selected = this.#stages[stage] ?? TourAppearance.home;
        for (const look of this.#stages) {
            for (const mesh of look.pieces) mesh.visible = look === selected;
        }
        this.#hair.scale.y = selected.cut ?? 1;
        this.#materials.forEach((material, i) => material.color.setHex(selected.mat[i]));
        SceneGeometry.panorama(this.#map, selected.sky);
        this.#current = stage;
    }
}
// One contact uniform per hit region. Materials shared with gloves, eyes or
// the other athlete must never receive the strike. All regions use the same
// shader program even when dormant, with no extra passes on first contact.
class ContactBlink {
    #pulse = new T.Vector4(0, 0, 0, 0);
    constructor(group, ...surfaces) {
        const copies = new Map();
        for (const mesh of group.children) {
            const source = mesh.material;
            if (!surfaces.includes(source)) continue;
            if (!copies.has(source)) {
                const material = source.clone();
                material.userData.blink = this.#pulse;
                material.onBeforeCompile = (shader) => {
                    shader.uniforms.blink = { value: this.#pulse };
                    shader.fragmentShader =
                        'uniform vec4 blink;\n' +
                        shader.fragmentShader.replace(
                            '#include <emissivemap_fragment>',
                            `#include <emissivemap_fragment>
                        if (blink.w > 0.0) {
                            vec3 offset = vViewPosition + (viewMatrix * vec4(blink.xyz, 1.0)).xyz;
                            float spot = 1.0 - smoothstep(0.05, 0.30, length(offset.xy));
                            float rim = 1.0 - abs(normal.z);
                            totalEmissiveRadiance += vec3(1.0, 0.82, 0.51) * blink.w * spot * (0.54 + rim * 1.5);
                        }`,
                        );
                };
                copies.set(source, material);
            }
            mesh.material = copies.get(source);
        }
    }
    paint(cue) {
        if (cue?.glow && cue.point) this.#pulse.set(cue.point.x, cue.point.y, cue.point.z, cue.glow);
        else this.#pulse.w = 0;
    }
}

export class DojangScene {
    response;
    #renderer;
    #fallback;
    #overruns = 0;
    #lastOnline = 0;
    // Some software WebGL implementations block the UI even at minimum
    // resolution. Reuse the existing canvas path until the round finishes.
    #draw(online) {
        const gl = this.#renderer;
        const now = performance.now();
        if (!online) {
            this.#overruns = this.#lastOnline = 0;
            if (this.#fallback) {
                this.#fallback.layer.remove();
                this.#fallback = null;
            }
        } else if (gl.isWebGLRenderer && !this.#fallback) {
            if (this.#lastOnline && now - this.#lastOnline > 65) this.#overruns++;
            else this.#overruns = Math.max(0, this.#overruns - 1);
            this.#lastOnline = now;
            if (this.#overruns >= 3) {
                const layer = document.createElement('canvas');
                layer.dataset.fallback = 'online';
                layer.setAttribute('aria-hidden', 'true');
                layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
                const renderer = new CanvasMeshRenderer(layer);
                renderer.bindGarment(this.#uniforms[0], this.#parts);
                renderer.bindGarment(this.#uniforms[1], this.#opponent);
                gl.domElement.after(layer);
                this.#fallback = { layer, renderer, drawn: -Infinity };
            }
        }
        if (this.#fallback) {
            const { layer, renderer, drawn } = this.#fallback;
            if (now - drawn < 40) return;
            if (layer.width !== innerWidth || layer.height !== innerHeight) renderer.setSize(innerWidth, innerHeight);
            this.#fallback.drawn = now;
            renderer.render(this.#scene, this.#display);
        } else if (this.response.available(gl, online)) {
            gl.render(this.#scene, this.#display);
            if (online) this.response.submitted();
        }
    }
    #scene;
    #camera;
    #bag;
    #bagBase;
    #boards;
    #chase = new ChaseView();
    #ring;
    #uniforms;
    #parts;
    #opponent;
    #playerMarker;
    #opponentMarker;
    #display = new T.OrthographicCamera();
    #bluePad;
    #redPad;
    #blueHead;
    #redHead;
    #bagPad;
    #ray;
    #focus;
    #cameraOffset;
    #blueEyes;
    #redEyes;
    #tour;
    #aspect = 1;
    #cameraHeight = 0;
    #backWall;
    #replay;
    constructor(canvas, { film = false } = {}) {
        const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
        canvas.dataset.renderer = context ? 'webgl2' : 'canvas';
        const R = context
            ? new T.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
            : new CanvasMeshRenderer(canvas);
        if (context) {
            R.shadowMap.enabled = true;
            R.shadowMap.type = T.PCFShadowMap;
        }
        const SCENE = new T.Scene(),
            CAM = new T.OrthographicCamera(-4, 4, 2, -2, 0.1, 65);
        SCENE.background = new T.Color(0xffd697);
        SCENE.add(new T.HemisphereLight(0xfff9e9, 0xcabbb6, 1.95));
        const LIGHT = new T.DirectionalLight(0xffe7bc, 2.35);
        LIGHT.position.set(3.5, 7, -3);
        LIGHT.castShadow = true;
        Object.assign(LIGHT.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 18 });
        LIGHT.shadow.mapSize.set(1024, 1024);
        LIGHT.shadow.normalBias = 0.012;
        SCENE.add(LIGHT);
        const FILL = new T.DirectionalLight(0xd8eeff, 1.2);
        FILL.position.set(-4, 5, 5);
        SCENE.add(FILL);

        const builder = new SceneGeometry();
        const INK = 0x142443,
            WHITE = 0xfff6df,
            BLUE = 0x1461bb,
            RED = 0xdc3929,
            GOLD = 0xffca54,
            SKIN = 0xffbb84,
            ACCENT = 0x328eed;
        const indoorStart = SCENE.children.length;
        const panorama = new T.CanvasTexture(document.createElement('canvas'));
        panorama.colorSpace = T.SRGBColorSpace;
        builder.mesh(SCENE, new T.PlaneGeometry(25.6, 9.6), new T.MeshBasicMaterial({ map: panorama }), 0, 2.98, -6.8);
        builder.box(SCENE, 24, 0.16, 16, 0xb56a46, 0, -0.09, 0);
        for (let i = -17; i <= 17; i++) {
            builder.box(SCENE, 0.012, 0.005, 13, 0x663733, i * 0.5, -0.007, 0);
        }
        const wallStart = SCENE.children.length;
        for (const X of [-8, -6, -4, -2, 2, 4, 6, 8]) {
            builder.box(SCENE, 0.21, 6, 0.27, 0x743232, X, 2.3, -4.5);
            builder.box(SCENE, 0.09, 4, 0.025, 0xbc5c36, X + 0.035, 2, -4.34);
            builder.box(SCENE, 0.34, 0.64, 0.4, 0x222039, X, 0.3, -4.5);
            builder.box(SCENE, 0.37, 0.08, 0.41, 0xe6a052, X, 0.63, -4.5);
            builder.box(SCENE, 0.8, 0.18, 0.55, 0x543235, X, 3.73, -4.5);
        }
        for (let i = -38; i <= 38; i++) {
            builder.box(SCENE, 0.055, 0.71, 0.085, 0x863d35, i * 0.23, 0.34, -4.72);
        }
        for (const Y of [0.1, 0.64, 0.76, 3.94, 4.24]) {
            builder.box(SCENE, 22, Y > 3 ? 0.25 : 0.105, 0.2, 0x662936, 0, Y, -4.65);
        }
        builder.box(SCENE, 22, 0.045, 0.19, 0xef9c56, 0, 0.826, -4.65);
        builder.box(SCENE, 22, 4, 1, 0x252133, 0, 6.29, -4.6);
        for (const S of [-1, 1]) {
            for (const X of [2.7, 5.15]) {
                builder.box(SCENE, 0.018, 1.2, 0.018, INK, X * S, 3.51, -4.12);
                builder.disc(SCENE, 0.166, 0.166, 0.4, 14, 0xff5927, X * S, 2.88, -4.12);
                for (const Y of [2.67, 3.09]) {
                    builder.disc(SCENE, 0.135, 0.135, 0.056, 14, 0x352438, X * S, Y, -4.12);
                }
                for (let j = 0; j < 5; j++) {
                    builder.disc(SCENE, 0.168, 0.168, 0.012, 14, 0xffb030, X * S, 2.72 + j * 0.077, -4.12);
                }
                builder.box(SCENE, 0.04, 0.14, 0.04, GOLD, X * S, 2.56, -4.12);
            }
            for (let j = 0; j < 3; j++) {
                const X = S * (3.45 + j * 1.2);
                for (let i = 0; i < 25; i++) {
                    const H = 0.16 + (0.5 + 0.5 * Math.sin(i * 48 + j)) * 1.38;
                    builder.mesh(
                        SCENE,
                        new T.IcosahedronGeometry(0.45 + (i % 4) * 0.08, 0),
                        [0x294357, 0x344e52, 0x486b5e, 0x6c8663][i % 4],
                        X + Math.cos(i * 144) * 0.64,
                        H,
                        -5.45 + Math.sin(i) * 0.3,
                    );
                }
            }
        }
        this.#backWall = SCENE.children.slice(wallStart);
        const [edge, field, grid, circle] = TourAppearance.home.mat;
        const MAT = builder.disc(SCENE, 4.62, 4.62, 0.054, 8, 0x164567, 0, -0.024, 0);
        MAT.rotation.y = Math.PI / 8;
        for (const [RADIUS, COLOR, Y] of [
            [4.38, edge, 0.004],
            [3.86, WHITE, 0.006],
            [3.8, field, 0.008],
        ]) {
            builder.disc(SCENE, RADIUS, RADIUS, 0.003, 8, COLOR, 0, Y, 0).rotation.y = Math.PI / 8;
        }
        for (let i = -5; i <= 5; i++) {
            const LEN = Math.min(7, 2 * (4.96 - Math.abs(i) * 0.64));
            builder.box(SCENE, LEN, 0.001, 0.008, grid, 0, 0.0105, i * 0.64);
            builder.box(SCENE, 0.008, 0.001, LEN, grid, i * 0.64, 0.0105, 0);
        }
        builder.ring(SCENE, 1.81, 0.025, circle, 0, 0.013, 0);
        for (const X of [-1.53, 1.53]) {
            builder.box(SCENE, 0.055, 0.002, 0.54, WHITE, X, 0.013, 0);
        }
        if (!film) this.#ring = new RingScene(SCENE, builder, SCENE.children.slice(indoorStart));
        const BAG = new T.Group();
        SCENE.add(BAG);
        const SHELL = builder.disc(BAG, 0.26, 0.26, 1.6, 40, RED, 0, 0, 0);
        SHELL.castShadow = true;
        for (const S of [-1, 1]) {
            builder.disc(BAG, 0.267, 0.267, 0.11, 40, INK, 0, 0.75 * S, 0);
            builder.disc(BAG, 0.268, 0.268, 0.019, 40, GOLD, 0, 0.674 * S, 0);
        }
        for (const Y of [-0.46, 0, 0.46]) {
            builder.disc(BAG, 0.266, 0.266, 0.32, 40, 0xf24c31, 0, Y, 0);
            for (const X of [0, Math.PI, -Math.PI / 2, Math.PI / 2]) {
                const BADGE = builder.mesh(
                    BAG,
                    new T.RingGeometry(0.073, 0.095, 28),
                    new T.MeshBasicMaterial({ color: WHITE }),
                    Math.sin(X) * 0.268,
                    Y,
                    Math.cos(X) * 0.268,
                );
                BADGE.rotation.y = X;
            }
        }
        builder.disc(BAG, 0.078, 0.078, 0.47, 24, INK, 0, -1, 0);
        const BAG_BASE = [
            builder.disc(SCENE, 0.27, 0.39, 0.17, 32, 0x12233a, 0.58, 0.102, 0),
            builder.disc(SCENE, 0.29, 0.31, 0.035, 32, RED, 0.58, 0.18, 0),
        ];
        const PARTS = Array.from({ length: 15 }, (_, i) => {
            const P = new T.Group();
            SCENE.add(P);
            function part(w, h, d, c, x = 0, y = 0, z = 0, r = 0.045) {
                return builder.box(P, w, h, d, c, x, y, z, r);
            }
            if (i === 0) {
                part(0.294, 0.072, 0.37, INK, 0, 0.036, 0, 0.032);

                // Black belt knot on the right-front corner (+Z when facing +X) with
                // two hanging tails that present their wide faces to the side camera.
                part(0.072, 0.086, 0.08, INK, 0.132, 0.032, 0.152, 0.03).rotation.set(0, 0.62, 0.15);
                part(0.064, 0.205, 0.022, INK, 0.1, -0.072, 0.18, 0.011).rotation.set(0.1, 0.55, -0.14);
                part(0.058, 0.175, 0.02, INK, 0.16, -0.055, 0.16, 0.01).rotation.set(-0.1, 0.72, 0.16);
            } else if (i === 1) {
                part(0.308, 0.332, 0.4, BLUE, 0, 0.004, 0, 0.065);
                const PLATE = SceneGeometry.shellShape();
                builder.plate(P, PLATE, 0.032, 0.012, BLUE, 0.142, 1);
                builder.plate(P, PLATE, 0.032, 0.012, BLUE, -0.142, -1);
                // Dobok V-neck bib tucked into each shell notch, with INK piping.
                const BIB = SceneGeometry.lapelShape();
                builder.plate(P, BIB, 0.02, 0.006, WHITE, 0.158, 1);
                builder.plate(P, BIB, 0.02, 0.006, WHITE, -0.158, -1);
                builder.plate(P, SceneGeometry.padShape(), 0.012, 0.008, ACCENT, 0.176, 1);
                for (const Z of [-0.048, 0, 0.048]) {
                    part(0.014, 0.07, 0.024, WHITE, 0.196, -0.038, Z, 0.007);
                }
                for (const S of [-1, 1]) {
                    part(0.14, 0.13, 0.03, ACCENT, 0, 0.03, 0.19 * S, 0.02);
                    for (let j = -1; j <= 1; j++) {
                        part(0.022, 0.064, 0.012, WHITE, 0.042 * j, 0.03, 0.204 * S, 0.008);
                    }
                }
                for (const F of [-1, 1]) {
                    for (const S of [-1, 1]) {
                        part(0.014, 0.112, 0.02, INK, 0.182 * F, 0.1035, 0.029 * S, 0.007).rotation.x = 0.61 * S;
                    }
                }
            } else if (i === 2) {
                builder.head(P, SKIN, BLUE);
            } else if (i === 5 || i === 8) {
                builder.ball(P, 0.08, INK, 0, 0.013, 0).scale.set(0.8, 1.52, 0.95);
                builder.ball(P, 0.08, BLUE, 0.012, 0.032, 0).scale.set(0.81, 1.13, 1);
                builder.disc(P, 0.079, 0.075, 0.035, 16, WHITE, 0, -0.042, 0);
            } else if (i === 11 || i === 14) {
                builder.ball(P, 0.092, BLUE, 0, 0.012, 0).scale.set(0.94, 1.06, 0.96);
                builder.disc(P, 0.083, 0.076, 0.044, 16, INK, 0, -0.043, 0);
            } else if ([4, 7, 10, 13].includes(i)) {
                const r = i < 9 ? 0.076 : 0.066;
                builder.disc(P, r, r + 0.004, 0.036, 16, BLUE, 0, i < 9 ? 0.216 : 0.113, 0);
            }
            return P;
        });
        // Same geometry and part index schema for both athletes; only team materials differ.
        const RED_ACCENT = new T.MeshStandardMaterial({ color: 0xff7054, roughness: 0.83 });
        const OPPONENT = PARTS.map((part) => {
            const copy = part.clone();
            for (const child of copy.children) {
                if (child.material === builder.material(BLUE)) child.material = builder.material(RED);
                if (child.material === builder.material(ACCENT)) child.material = RED_ACCENT;
            }
            copy.visible = false;
            SCENE.add(copy);
            return copy;
        });
        if (!film) {
            this.#bluePad = new ContactBlink(PARTS[1], builder.material(BLUE), builder.material(ACCENT));
            this.#redPad = new ContactBlink(OPPONENT[1], builder.material(RED), RED_ACCENT);
            const face = [builder.material(SKIN), builder.material(0x192039)];
            this.#blueHead = new ContactBlink(PARTS[2], builder.material(BLUE), ...face);
            this.#redHead = new ContactBlink(OPPONENT[2], builder.material(RED), ...face);
            this.#bagPad = new ContactBlink(BAG, builder.material(RED), builder.material(0xf24c31));
        }
        this.#tour = new TourAppearance(builder, OPPONENT[2], panorama, RED);
        const marks = FighterEyes.marks();
        this.#blueEyes = new FighterEyes(PARTS[2], marks);
        this.#redEyes = new FighterEyes(OPPONENT[2], marks);
        const PLAYER_MARKER = builder.marker(SCENE, 0x87fff0),
            OPPONENT_MARKER = builder.marker(SCENE, 0xffb4a1);
        this.#moveMarker(OPPONENT_MARKER, null, false);
        const RAY = new T.Raycaster(),
            FOCUS = new T.Vector3(),
            CAMERA_OFFSET = new T.Vector3(0, 3.3, 10);
        this.#renderer = R;
        this.response = new DuelResponse(canvas, context);
        this.#scene = SCENE;
        this.#camera = CAM;
        this.#bag = BAG;
        this.#bagBase = BAG_BASE;
        if (!film) this.#boards = new BoardScene(SCENE, builder);
        this.#uniforms = [PARTS, OPPONENT].map((parts) => {
            const cloth = builder.mesh(SCENE, new DobokGeometry(), WHITE, 0, 0, 0, true);
            cloth.frustumCulled = false;
            if (!context) R.bindGarment(cloth, parts);
            return cloth;
        });
        this.#parts = PARTS;
        this.#opponent = OPPONENT;
        this.#playerMarker = PLAYER_MARKER;
        this.#opponentMarker = OPPONENT_MARKER;
        this.#ray = RAY;
        this.#focus = FOCUS;
        this.#cameraOffset = CAMERA_OFFSET;
        // The cinematic sizes its own letterboxed canvas and owns its resize listener.
        if (!film) {
            this.#resize();
            window.addEventListener('resize', () => this.#resize());
        }
    }
    // A standalone cinematic owns a fresh scene. No match state or live renderer is borrowed.
    static filmSet(canvas) {
        const set = new DojangScene(canvas, { film: true });
        if (!set.#renderer.isWebGLRenderer) throw Error('WebGL 2 required for the film preview');
        set.#bag.visible = false;
        for (const item of set.#bagBase) item.visible = false;
        set.#moveMarker(set.#playerMarker, null, false);
        for (const part of set.#opponent) part.visible = true;
        return {
            world: set.#scene,
            bag: set.#bag,
            appearance: set.#tour,
            camera: set.#camera,
            renderer: set.#renderer,
            blue: set.#parts,
            red: set.#opponent,
            cloth: set.#uniforms,
            eyes: [set.#blueEyes, set.#redEyes],
        };
    }
    prepareCliff() {
        this.#ring.prepare(this.#renderer);
    }
    setTourStage(stage) {
        this.#tour.set(stage);
    }
    #moveMarker({ circle, shadow }, root, visible = true) {
        circle.visible = shadow.visible = visible;
        if (!visible) return;
        const [x, y, z] = root;
        circle.position.set(x, 0.022, z);
        shadow.position.set(x, 0.018, z);
        shadow.material.opacity = 0.29 - y * 0.2;
    }
    #frame(height) {
        if (height === this.#cameraHeight) return;
        this.#cameraHeight = height;
        this.#camera.top = height / 2;
        this.#camera.bottom = -height / 2;
        this.#camera.right = (height * this.#aspect) / 2;
        this.#camera.left = -this.#camera.right;
        this.#camera.updateProjectionMatrix();
    }
    #resize() {
        this.#aspect = innerWidth / innerHeight;
        this.#cameraHeight = 0;
        this.#chase.reset();
        this.#frame(Math.max(4.28, 3.94 / this.#aspect));
        this.#renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
        this.#renderer.setSize(innerWidth, innerHeight, false);
    }
    paintReplay(f, clip, cut, cues, offset) {
        if (this.#replay?.clip !== clip) {
            this.#replay = { clip, camera: new ReplayCamera(clip) };
        }
        if (this.#replay.cut !== cut) {
            this.resetImpact();
            this.#replay.cut = cut;
        }
        this.paint(f, cues, offset, this.#replay);
    }
    endReplay() {
        this.#replay = undefined;
        this.resetImpact();
    }
    paint(f, cues, offset, replay) {
        const [X, Y, Z] = f.root;
        const opponent = f.match && f.opponent;
        this.#cameraOffset.set(0, 3.3, 10);
        this.#ring.select(f.match?.ring);
        if (!f.boards?.moving) this.#chase.reset();
        if (replay) {
            this.#frame(replay.camera.frame(f.clock, replay.cut, this.#aspect, this.#focus, this.#cameraOffset));
        } else if (f.boards) {
            // A three-quarter view separates the aim face and the stack. Follow
            // both the athlete and the rack when the player backs up or circles.
            const b = f.boards;
            this.#cameraOffset.set(-5.9, 2.95, 8.1);
            if (b.moving) {
                this.#frame(this.#chase.frame(f, this.#focus, this.#cameraOffset, this.#aspect));
            } else {
                this.#focus.set((X + b.x + b.spacing * b.count) * 0.5, 1.1 + Y * 0.25, (Z + b.z) * 0.5);
                const span = Math.abs((b.x - X) * 0.81 + (b.z - Z) * 0.59);
                this.#frame(Math.max(3.22 + Math.abs(b.z - Z) * 0.18, (span + 2.05) / this.#aspect));
            }
        } else if (f.match?.ring) {
            this.#frame(this.#ring.frame(f, this.#focus, this.#aspect, this.#cameraOffset));
        } else if (opponent) {
            const [ox, oy, oz] = opponent.root;
            this.#focus.set((X + ox) * 0.5, 1.14 + (Y + oy) * 0.215, (Z + oz) * 0.5);
            const spanX = Math.abs(X - ox) + 2.0;
            const spanY = 4.28 + Math.abs(Y - oy) + Math.abs(Z - oz) * 0.32;
            this.#frame(Math.max(spanY, Math.max(3.94, spanX) / this.#aspect));
        } else {
            this.#focus.set((X + 0.55) * 0.66, 1.14 + Y * 0.43, Z * 0.77);
            this.#frame(Math.max(4.28, 3.94 / this.#aspect));
        }
        const blue = f.redSeat ? opponent : f;
        const red = f.redSeat ? f : opponent;
        // The original court is open on three sides. Cut away the rear
        // pillars and roof when looking into the court from behind them.
        const showWall = !f.match?.ring && (!(f.boards?.moving || replay) || this.#cameraOffset.z > 0);
        if (this.#backWall[0].visible !== showWall) for (const part of this.#backWall) part.visible = showWall;
        this.#camera.position.copy(this.#focus).add(this.#cameraOffset);
        this.#camera.lookAt(this.#focus);
        this.#camera.updateMatrixWorld();
        if (f.match?.ring) this.#ring.paint(f, this.#camera);
        this.#moveMarker(this.#playerMarker, blue.root, !f.match?.ring);
        this.#moveMarker(this.#opponentMarker, red?.root, !!red && !f.match?.ring);
        this.#bag.visible = !opponent && !f.boards;
        this.#bagBase.forEach((m) => (m.visible = this.#bag.visible));
        this.#boards.paint(f.boards, f.clock, f.root);
        this.#bag.position.copy(f.bag);
        this.#parts.forEach((p, i) => {
            p.position.copy(blue.parts[i][0]);
            p.quaternion.copy(blue.parts[i][1]);
        });
        this.#opponent.forEach((p, i) => {
            p.visible = !!opponent;
            if (opponent) {
                p.position.copy(red.parts[i][0]);
                p.quaternion.copy(red.parts[i][1]);
            }
        });
        const blueHealth = f.redSeat ? f.match.opponentHealth : f.match?.playerHealth;
        this.#blueEyes.paint(this.#camera, f.clock, blue, blueHealth, opponent ? cues?.red : null);
        if (opponent)
            this.#redEyes.paint(
                this.#camera,
                f.clock,
                red,
                f.redSeat ? f.match.playerHealth : f.match.opponentHealth,
                cues?.blue,
            );
        const blueHit = opponent && cues?.red;
        const redHit = opponent && cues?.blue;
        this.#blueHead.paint(blueHit?.head && blueHit);
        this.#redHead.paint(redHit?.head && redHit);
        this.#bluePad.paint(!blueHit?.head && blueHit);
        this.#redPad.paint(!redHit?.head && redHit);
        this.#bagPad.paint(this.#bag.visible && cues?.blue);
        this.#uniforms[0].geometry.pose(this.#parts);
        this.#uniforms[1].visible = !!opponent;
        if (opponent) this.#uniforms[1].geometry.pose(this.#opponent);
        // Only the rendered view moves. Aim rays always use the stable camera.
        this.#display.copy(this.#camera, false);
        if (offset && (offset.shakeX || offset.shakeY || offset.zoomScale !== 1)) {
            const unit = this.#cameraHeight / innerHeight;
            this.#display.translateX(-offset.shakeX * unit);
            this.#display.translateY(offset.shakeY * unit);
            this.#display.zoom = offset.zoomScale;
            this.#display.updateProjectionMatrix();
            this.#display.updateMatrixWorld();
        }
        const online = !!f.net && !replay;
        this.#draw(online);
        const loss = f.match?.ring?.loss;
        if (loss !== 'player' && loss !== 'opponent') {
            this.#fall = undefined;
            return;
        }
        const body = loss === 'player' ? f : opponent;
        // Include the extent of the head, gloves and feet beyond their pivots.
        let top = -Infinity;
        for (const [p] of body.parts) top = Math.max(top, this.#projected.copy(p).project(this.#display).y);
        const remaining = (top + 1) * 0.5 + (0.3 * this.#display.zoom) / this.#cameraHeight;
        const priorExit = this.#fall && this.#fall.clock <= f.clock ? this.#fall.outAt : undefined;
        this.#fall = {
            clock: f.clock,
            remaining,
            outAt: remaining <= 0 ? (priorExit ?? performance.now()) : undefined,
        };
    }
    #fall;
    get fall() {
        return this.#fall;
    }
    // On unusually tall screens the last recorded pose can still peek into
    // the bottom of the frame. Finish the pan without inventing more physics.
    finishFall(dt) {
        const fall = this.#fall;
        const rise = Math.min(fall.remaining, dt * 1.8);
        this.#display.translateY((rise * this.#cameraHeight) / this.#display.zoom);
        this.#display.updateMatrixWorld();
        this.#draw(!!this.#fallback);
        fall.remaining -= rise;
        if (fall.remaining <= 0) fall.outAt = performance.now();
    }
    #projected = new T.Vector3();
    get width() {
        return innerWidth;
    }
    get height() {
        return innerHeight;
    }
    worldToScreenInto(x, y, z, out) {
        const point = this.#projected.set(x, y, z).project(this.#display);
        out.x = ((point.x + 1) * this.width) / 2;
        out.y = ((1 - point.y) * this.height) / 2;
        return out;
    }
    get pixelsPerMeter() {
        return (this.height * this.#display.zoom) / this.#cameraHeight;
    }
    boardObscured(f) {
        const b = f.boards;
        const { x, z } = this.#cameraOffset;
        // An edge-on stack can hide the bullseye until the orbit catches up.
        if ((Math.sin(b.yaw) * z - Math.cos(b.yaw) * x) / Math.hypot(x, z) < 0.32) return true;
        const point = this.#projected.set(b.x, b.y, b.z).project(this.#display);
        const u = point.x,
            v = point.y;
        const scale = this.#display.zoom / this.#cameraHeight;
        for (let i = 0; i < 3; i++) {
            point.copy(f.parts[i][0]).project(this.#display);
            if (Math.hypot((point.x - u) * this.#aspect, point.y - v) < 0.58 * scale) return true;
        }
        return false;
    }
    chaseMovement(command) {
        return this.#chase.movement(command);
    }
    target(x, y, f) {
        this.#ray.setFromCamera(new T.Vector2((2 * x) / innerWidth - 1, 1 - (2 * y) / innerHeight), this.#camera);
        if (f.boards) {
            const b = f.boards;
            if (b.moving) {
                const center = new T.Vector3(b.x, b.y, b.z);
                const normal = new T.Vector3(Math.cos(b.yaw), 0, -Math.sin(b.yaw));
                const ray = this.#ray.ray;
                // Avoid an unbounded aim distance when the face turns edge-on.
                // At grazing angles use the plane through the target parallel
                // to the screen, preserving the player's off-centre tap.
                const alignment = Math.abs(normal.dot(ray.direction));
                if (alignment < 0.34) {
                    if (normal.dot(ray.direction) < 0) normal.negate();
                    normal.lerp(ray.direction, 1 - T.MathUtils.smoothstep(alignment, 0, 0.34)).normalize();
                }
                return ray.intersectPlane(new T.Plane().setFromNormalAndCoplanarPoint(normal, center), new T.Vector3());
            }
            const front = this.#ray.ray.intersectPlane(new T.Plane(new T.Vector3(-1, 0, 0), b.x), new T.Vector3());
            // The exposed edges are part of the same target. For a side tap,
            // project back to the corresponding point on the striking face.
            const half = b.width / 2;
            if (Math.abs(front.y - b.y) < b.height / 2 + 0.17 && Math.abs(front.z - b.z) < half + 0.08) return front;
            const side = this.#ray.ray.intersectPlane(
                new T.Plane(new T.Vector3(0, 0, 1), -b.z - half),
                new T.Vector3(),
            );
            if (
                side.x >= b.x &&
                side.x <= b.x + b.spacing * b.count + 0.07 &&
                Math.abs(side.y - b.y) < b.height / 2 + 0.08
            )
                return new T.Vector3(b.x, side.y, b.z);
            return this.#ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), -f.root[2]), new T.Vector3());
        }
        if (f.match && f.opponent) {
            // Aim at the actual torso or head position, on the side facing the player.
            // The generous click area is only input assistance, not a hit/score condition.
            // Near the far cliff the camera can turn past 90 degrees before
            // the pelvis clears the lip. Keep the picking plane facing the view.
            const normal = f.match.ring ? this.#cameraOffset.clone().setY(0).normalize() : new T.Vector3(0, 0, 1);
            const planeAt = (p) => this.#ray.ray.intersectPlane(new T.Plane(normal, -normal.dot(p)), new T.Vector3());
            for (const [index, width, height, radius] of [
                [2, 0.23, 0.17, 0.119],
                [1, 0.28, 0.24, 0.145],
            ]) {
                const body = f.opponent.parts[index][0];
                const hit = planeAt(body);
                if (hit && Math.hypot(hit.x - body.x, hit.z - body.z) < width && Math.abs(hit.y - body.y) < height) {
                    const toward = new T.Vector3(f.root[0] - body.x, 0, f.root[2] - body.z).normalize();
                    const aimY = Math.max(body.y - height * 0.5, Math.min(body.y + height * 0.5, hit.y));
                    return new T.Vector3(body.x, aimY, body.z).addScaledVector(toward, radius);
                }
            }
            return planeAt(new T.Vector3(...f.root));
        }
        const BAG_POINT = this.#ray.ray.intersectPlane(
            new T.Plane(new T.Vector3(0, 0, 1), -(f.bag.z + 0.26)),
            new T.Vector3(),
        );
        if (Math.abs(BAG_POINT.x - f.bag.x) < 0.32 && Math.abs(BAG_POINT.y - f.bag.y) < 0.87) {
            const TOWARD = new T.Vector3(f.root[0] - f.bag.x, 0, f.root[2] - f.bag.z).normalize();
            return new T.Vector3(f.bag.x, BAG_POINT.y, f.bag.z).addScaledVector(TOWARD, 0.252);
        }
        return this.#ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), -f.root[2]), new T.Vector3());
    }

    resetImpact() {
        this.#blueEyes.reset();
        this.#redEyes.reset();
    }
}
