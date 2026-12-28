import * as T from 'three';
import { DojangScene } from '../dojang/scene.js';
import { FilmActor } from './actor.js';
import { FilmProps } from './props.js';
import { Broadcast } from './broadcast.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const ink = 0x1a2135;
function put(parent, mesh, x, y, z) {
    parent.add(mesh);
    mesh.position.set(x, y, z);
    return mesh;
}
function shape(parent, geometry, color, x, y, z) {
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: 0.82 }));
    mesh.castShadow = mesh.receiveShadow = true;
    return put(parent, mesh, x, y, z);
}
function box(parent, color, x, y, z, w, h, d, r = 0.02) {
    return shape(parent, new RoundedBoxGeometry(w, h, d, 2, r), color, x, y, z);
}

export class FilmSet {
    #room = new T.Group();
    #wardrobe = [];
    #whiskers = [];
    #location;
    constructor(canvas, { tour = false } = {}) {
        Object.assign(this, DojangScene.filmSet(canvas));
        const { world, blue, red } = this;
        if (!tour) this.tvFeed = new Broadcast(red);
        world.add(this.#room);
        this.coach = new FilmActor(red);
        this.hero = new FilmActor(blue);
        this.#costume();
        const [sky, sun, fill] = world.children.filter((o) => o.isLight);
        this.sky = sky;
        this.sun = sun;
        sky.color.setHex(0xffedd3);
        sky.groundColor.setHex(0xaf93ab);
        sun.color.setHex(0xffcb83);
        sun.position.set(-4, 6, -3);
        sun.shadow.radius = 3;
        fill.position.set(4, 4, 6);
        fill.color.setHex(0xffefe6);
        fill.intensity = 1.35;
        this.spot = put(world, new T.SpotLight(0xffe0aa, 0, 10, 0.36, 0.75, 1.6), 2.8, 4.2, 1);
        world.add(this.spot.target);
        this.spot.target.position.set(1.2, 0.7, 0);
        this.tv = put(this.#room, FilmProps.television(this.tvFeed?.texture ?? null), -2.48, 1.015, -1.98);
        this.tv.rotation.y = 0.18;
        this.screen = this.tv.getObjectByName('screen');
        box(this.#room, 0x6a3427, -2.48, 0.18, -1.98, 1.98, 0.35, 0.86);
        this.pig = put(this.#room, FilmProps.pig(), 0, 0, 0);
        this.logo = put(this.#room, FilmProps.badge(), 1.55, 2.24, -3.56);
        this.logo.scale.setScalar(2.6);
        box(this.#room, ink, 1.55, 2.31, -3.69, 1.34, 1.86, 0.055);
        box(this.#room, 0xe19a3a, 1.55, 1.38, -3.65, 1.36, 0.06, 0.11);
        box(this.#room, 0xe19a3a, 1.55, 3.25, -3.65, 1.36, 0.06, 0.11);
        for (const x of [0.97, 2.13]) box(this.#room, 0x663627, x, 3.72, -3.67, 0.033, 0.91, 0.035);
        this.ties = [1, -1].map((side) => {
            const pivot = put(blue[2], new T.Group(), -0.18, 0.079, side * 0.043);
            box(pivot, 0x1766cb, -0.139, 0, 0, 0.29, 0.049, 0.036, 0.016);
            return pivot;
        });
        this.pin = put(blue[1], FilmProps.badge(), 0.212, 0.009, 0);
        this.pin.rotation.y = Math.PI / 2;
        this.pin.scale.setScalar(0.63);
        for (const [x, z, a] of [
            [-3.65, -1, 0.19],
            [-3.79, 0.13, -0.2],
            [2.9, -2.4, -0.3],
            [3.66, -1.65, 0.25],
        ]) {
            const carton = put(this.#room, FilmProps.carton(), x, 0.02, z);
            carton.rotation.y = a;
            if (x > 0) {
                for (const s of [-1, 1])
                    shape(
                        carton,
                        new T.CylinderGeometry(0.13, 0.13, 1.15, 20),
                        s === 1 ? 0xc34e36 : 0x1f5270,
                        s * 0.16,
                        0.6,
                        0,
                    ).rotation.z = -s * 0.18;
            }
        }
        this.roll = put(world, new T.Group(), -0.3, 0.17, 0.64);
        for (const [r, d, col] of [
            [0.16, 1.12, 0x276d6f],
            [0.135, 1.135, 0x81d0bc],
            [0.112, 1.145, 0x286e71],
            [0.083, 1.15, 0x81d0bc],
            [0.06, 1.154, 0x174f60],
        ]) {
            shape(this.roll, new T.CylinderGeometry(r, r, d, 36), col, 0, 0, 0).rotation.x = Math.PI / 2;
        }
        this.strip = box(world, 0x4c9994, 0, 0.039, 0.64, 1, 0.04, 1.12);
        this.sill = box(world, 0xa95431, 1.18, 0.065, 0, 0.18, 0.12, 2.65);
        this.gate = put(world, new T.Group(), 1.18, 0, -1.28);
        {
            const z = 0;
            box(this.gate, 0x74322f, 0, 1.51, z, 0.22, 3, 0.22);
            box(this.gate, ink, 0, 0.19, z, 0.32, 0.38, 0.32);
            box(this.gate, 0xf4b94a, 0, 0.405, z, 0.31, 0.065, 0.31);
        }
        box(this.gate, ink, 0, 2.94, 1.28, 0.6, 0.24, 3.15);
        this.dust = new T.InstancedMesh(
            new T.IcosahedronGeometry(0.019, 0),
            new T.MeshBasicMaterial({ color: 0xffefd2 }),
            22,
        );
        world.add(this.dust);
        this.dust.frustumCulled = false;
        this.temp = new T.Object3D();
        this.broadcastTime = -1;
        this.mood = new T.Scene();
        this.glass = new T.ShaderMaterial({
            transparent: true,
            depthTest: false,
            depthWrite: false,
            uniforms: {
                clock: { value: 0 },
                sunrise: { value: 0 },
                iris: { value: 0 },
                live: { value: 0 },
                focus: { value: new T.Vector2() },
            },
            vertexShader: `varying vec2 point;
            void main(){point=uv;gl_Position=vec4(position.xy,0.,1.);}`,
            fragmentShader: `varying vec2 point;
            uniform float clock, sunrise, iris, live;
            uniform vec2 focus;
            void main(){
                vec2 xy=(point-focus)*vec2(1.45,1.);
                float dist=length(xy);
                float edge=smoothstep(.18,.97,dist);
                float dust=fract(sin(dot(floor(gl_FragCoord.xy)+mod(floor(clock*24.),19.),vec2(13.71,81.03)))*43617.);
                float beam=smoothstep(.84,1.,sin(point.x*14.+point.y*7.+.32*sin(clock*.51)));
                float shade=.035+edge*(.35+.19*(1.-sunrise));
                float warmth=.045*sunrise+beam*.027*point.y;
                vec3 tint=mix(vec3(.018,.026,.108),vec3(.14,.045,.04),sunrise);
                vec3 light=tint+vec3(1.,.61,.17)*warmth/(shade+warmth);
                float cut=smoothstep(1.18-iris*1.26,1.24-iris*1.26,dist);
                gl_FragColor=vec4(mix(light,vec3(.012,.018,.038),cut),mix(shade+warmth+.027*(dust-.5),1.,cut));
                if(live>.5){
                    vec2 edge=abs(point-.5);
                    vec2 bars=abs(edge-vec2(.44,.41));
                    if((bars.x<.002&&edge.y>.315&&edge.y<=.41)||(bars.y<.003&&edge.x>.385&&edge.x<=.441))
                        gl_FragColor=vec4(.99,.98,.9,.83);
                    if(length((point-vec2(.11,.83))*vec2(1.777,1.))<.022)
                        gl_FragColor=vec4(1.,.09,.04,.8+.2*cos(clock*9.));
                }
            }`,
        });
        const plane = new T.Mesh(new T.PlaneGeometry(2, 2), this.glass);
        plane.frustumCulled = false;
        this.mood.add(plane);
        const shadowMap = document.createElement('canvas');
        shadowMap.width = shadowMap.height = 96;
        const ctx = shadowMap.getContext('2d');
        const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
        grad.addColorStop(0, 'rgba(13,17,38,.66)');
        grad.addColorStop(1, 'rgba(13,17,38,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 96, 96);
        const shadow = new T.MeshBasicMaterial({
            map: new T.CanvasTexture(shadowMap),
            depthWrite: false,
            transparent: true,
        });
        this.contact = [0, 1].map(() => {
            const a = put(world, new T.Mesh(new T.PlaneGeometry(1.5, 0.96), shadow), 0, 0.019, 0);
            a.rotation.x = -Math.PI / 2;
            return a;
        });
        this.key = put(world, new T.SpotLight(0xfff3cd, 38, 11, 0.48, 0.72, 1.8), -2.8, 3.6, 2.4);
        world.add(this.key.target);
        this.key.target.position.set(-1.25, 1, 0);
        this.horizon = world.children.find((o) => o.material?.map && o.position.z === -6.8);
        this.setSize();
        window.addEventListener('resize', this.#resize);
    }
    #resize = () => this.setSize();
    dispose() {
        window.removeEventListener('resize', this.#resize);
        this.tvFeed?.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }
    bindBand(t, pull) {
        this.ties.forEach((tie, i) => {
            const side = i === 0 ? 1 : -1;
            tie.visible = t >= 14.68;
            tie.rotation.set(
                0,
                side * (t < 15.51 ? 1.38 : 0.35),
                t < 15.51 ? 0.78 * (1 - pull) : 0.35 + 0.28 * side + 0.16 * Math.sin(t * 19 + side),
                'YXZ',
            );
        });
    }
    get statistics() {
        const { render, programs } = this.renderer.info;
        return { calls: render.calls, triangles: render.triangles, shaders: programs.length };
    }
    grade(t, lamp) {
        this.renderer.info.reset();
        const u = this.glass.uniforms;
        u.clock.value = t;
        u.sunrise.value = lamp;
        u.iris.value = T.MathUtils.smoothstep(t, 21.22, 21.92);
        u.focus.value.set(0.5, 0.5);
        this.key.intensity = t < 7.42 ? 25 : 9;
        this.horizon.material.color.setRGB(0.34 + 0.49 * lamp, 0.39 + 0.38 * lamp, 0.54 + 0.16 * lamp);
    }
    setSize() {
        const canvas = this.renderer.domElement;
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    }
    location(stage) {
        const home = stage === null;
        if (this.#location === stage) return;
        this.#location = stage;
        this.#room.visible = home;
        this.appearance.set(stage);
        for (const [item, original, coach] of this.#wardrobe) item.material = home ? coach : original;
        for (const part of this.#whiskers) part.visible = home;
        this.red[1].scale.set(home ? 1.14 : 1, 1, home ? 1.08 : 1);
        this.red[2].scale.setScalar(home ? 1.07 : 1);
    }
    #costume() {
        const head = this.red[2];
        const dark = new T.MeshStandardMaterial({ color: 0x303449 });
        for (const part of this.red) {
            for (const child of part.children) {
                if ([0xdc3929, 0xff7054].includes(child.material?.color.getHex())) {
                    this.#wardrobe.push([child, child.material, dark]);
                    child.material = dark;
                }
            }
        }
        const hair = head.getObjectByName('hair');
        const grey = new T.MeshStandardMaterial({ color: 0x676576 });
        this.#wardrobe.push([hair, hair.material, grey]);
        hair.material = grey;
        for (const side of [-1, 1]) {
            const mustache = shape(head, new T.SphereGeometry(0.058, 16, 10), ink, 0.208, -0.082, side * 0.063);
            mustache.scale.set(0.53, 0.53, 1.31);
            mustache.rotation.x = 0.29 * side;
            const brow = box(head, ink, 0.183, 0.092, 0.083 * side, 0.03, 0.03, 0.129, 0.014);
            brow.rotation.x = side * -0.17;
            this.#whiskers.push(mustache, brow);
        }
        this.red[1].scale.set(1.14, 1, 1.08);
        this.red[2].scale.setScalar(1.07);
    }
    dustPuff(time, from) {
        this.dust.visible = time >= 0 && time < 0.68;
        if (!this.dust.visible) return;
        for (let i = 0; i < 22; i++) {
            const u = time * (1 + 0.13 * (i % 4));
            const p = this.temp;
            p.position.copy(from);
            p.position.x += Math.sin(i * 23) * (0.015 + u * 0.51);
            p.position.y -= 0.15 + u * 0.19 + u * u * (0.52 + i * 0.07);
            p.position.z += Math.cos(i * 71) * u * 0.31;
            p.scale.setScalar(Math.max(0, 1 - u * 1.51) * (0.55 + (i % 4) * 0.34));
            p.updateMatrix();
            this.dust.setMatrixAt(i, p.matrix);
        }
        this.dust.instanceMatrix.needsUpdate = true;
    }
    frame(x, y, z, h, angle = 0, pitch = 0.09) {
        const c = this.camera;
        c.position.set(x + 10 * Math.sin(angle), y + 10 * pitch, z + 10 * Math.cos(angle));
        c.lookAt(x, y, z);
        c.top = h / 2;
        c.bottom = -h / 2;
        c.left = (-h * 8) / 9;
        c.right = -c.left;
        c.updateProjectionMatrix();
        c.updateMatrixWorld();
    }
    look(i, t, { blink = 0, gaze = 0, up = 0, wide = 0 } = {}) {
        const head = (i ? this.red : this.blue)[2];
        this.eyes[i].paint(this.camera, t, {}, 100, null);
        for (const m of head.children) {
            const { whiteSide, eyeSide } = m.userData;
            if (!whiteSide && !eyeSide) continue;
            if (eyeSide) {
                const q = new T.Vector3(m.position.x - 0.177, m.position.y - 0.007, m.position.z - 0.081 * eyeSide);
                q.z += gaze * 0.057;
                q.y += up * 0.053;
                q.setLength(0.079 * (1 + 0.19 * wide));
                m.position.set(0.177 + q.x, 0.007 + q.y * (1 - blink), 0.081 * eyeSide + q.z);
                m.scale.multiplyScalar(1 - 0.36 * wide);
            } else m.scale.multiplyScalar(1 + 0.19 * wide);
            m.scale.y *= 1 - 0.96 * blink;
        }
    }
    draw(t, blue, red) {
        this.look(0, t, blue);
        this.look(1, t, red);
        this.cloth[0].geometry.pose(this.blue);
        this.cloth[1].geometry.pose(this.red);
        for (const [index, parts] of [this.blue, this.red].entries()) {
            const a = this.contact[index],
                p = parts[0].position;
            a.position.set(p.x, 0.019, p.z);
            if (index === 0 && t > 18.8 && t < 19.9) a.position.x += 0.22;
        }
        this.renderer.info.autoReset = false;
        this.renderer.render(this.world, this.camera);
        this.renderer.autoClear = false;
        this.renderer.render(this.mood, this.camera);
        this.renderer.autoClear = true;
    }
    tvAt(time) {
        this.screen.visible = time >= 0;
        if (time < 0) return;
        const now = Math.min(3.8, time);
        if (this.broadcastTime !== now) {
            this.tvFeed.paint(this.renderer, now);
            this.broadcastTime = now;
        }
    }
}
