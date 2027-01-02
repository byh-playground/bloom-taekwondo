import * as THREE from 'three';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const COUNT = 72;
const surface = 0.026;

// Broken, tapered brush arcs in the plane of the tatami. Bake one
// transparent stamp and let the two athletes share it.
function pressureStamp() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.translate(256, 256);
    ctx.strokeStyle = '#fff';
    for (let i = 0; i < 19; i++) {
        const a = i * 2.4;
        const r = 178 + ((i * 47) % 59);
        for (let j = 0; j < 16; j++) {
            const t = a + j * 0.048;
            ctx.beginPath();
            ctx.lineWidth = (i % 3 === 0 ? 10 : 4) * (1 - j / 16);
            ctx.globalAlpha = (1 - j / 18) * (i % 3 === 0 ? 1 : 0.7);
            ctx.arc(0, 0, r, t, t + 0.05);
            ctx.stroke();
        }
    }
    return new THREE.CanvasTexture(canvas);
}

function track(scene, geometry, map) {
    const wave = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
            map,
            transparent: true,
            depthWrite: false,
            toneMapped: false,
        }),
    );
    wave.rotation.x = -Math.PI / 2;
    scene.add(wave);
    return { wave, feet: [new THREE.Vector3(), new THREE.Vector3()], next: [0, 0] };
}

// All cues read the same displayed pose as the meshes. They do not write
// to the worker, and a held final frame can finish its landing animation.
export class MatEffects {
    #pool = Array.from({ length: COUNT }, () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3() }));
    #cursor = 0;
    #stamp = new THREE.Object3D();
    #tint = new THREE.Color();
    #direction = new THREE.Vector3();
    #batch = new THREE.InstancedMesh(
        new THREE.OctahedronGeometry(1),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false }),
        COUNT,
    );
    #tracks;
    constructor(scene) {
        const map = pressureStamp(),
            plane = new THREE.PlaneGeometry();
        this.#tracks = [track(scene, plane, map), track(scene, plane, map)];
        this.#batch.frustumCulled = false;
        this.#batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(this.#batch);
        this.reset();
    }
    reset() {
        for (const t of this.#tracks) {
            t.next.fill(0);
            t.wave.visible = false;
            t.start = -Infinity;
            t.landed = false;
            t.score = 0;
        }
        for (const p of this.#pool) p.end = -Infinity;
        this.#batch.visible = false;
        this.lastTime = undefined;
    }
    #emit(now, point, velocity, color, width, length, duration, gravity) {
        const p = this.#pool[this.#cursor++ % COUNT];
        p.position.copy(point);
        p.velocity.copy(velocity);
        p.color = color;
        p.width = width;
        p.length = length;
        p.start = now;
        p.end = now + duration;
        p.gravity = gravity;
    }
    #landing(t, now, point, power, ippon) {
        t.wave.position.set(point.x, surface, point.z);
        t.wave.material.color.setHex(ippon ? 0xffcf69 : 0xfff4d9);
        t.start = now;
        t.power = power;
        // Low, broad puffs stay on the mat. Thin flecks follow short
        // ballistic arcs, with a larger golden spray on a scoring throw.
        const n = ippon ? 32 : 18;
        for (let i = 0; i < n; i++) {
            const a = i * 2.4;
            const puff = i % 2 === 0;
            const speed = (1.7 + (i % 7) * 0.32) * power;
            const v = this.#direction.set(Math.cos(a) * speed, puff ? 0.22 : 1.3 + (i % 4) * 0.5, Math.sin(a) * speed);
            this.#emit(
                now,
                t.wave.position,
                v,
                puff ? 0xead6af : ippon ? 0xffcf69 : 0xfff8e6,
                (puff ? 0.11 : 0.026) * power,
                (puff ? 0.19 : 0.15) * power,
                puff ? 390 : 310,
                puff ? 0 : 12,
            );
        }
    }
    #observe(t, athlete, score, impulse, now, dt) {
        const trunk = athlete.parts[1][0],
            hips = athlete.parts[0][0];
        const ippon = score > t.score;
        if (ippon || (athlete.onMat && !t.landed && dt > 0)) {
            const contact = ippon || trunk.y < hips.y ? trunk : hips;
            this.#landing(t, now, contact, ippon ? Math.min(1.35, 0.85 + impulse * 0.25) : 0.57, ippon);
        }
        t.score = score;
        t.landed = athlete.onMat;
        for (let i = 0; i < 2; i++) {
            const foot = athlete.parts[i ? 8 : 5][0],
                prev = t.feet[i];
            const v = this.#direction.subVectors(foot, prev);
            if (dt > 0 && dt < 0.12 && now >= t.next[i] && !athlete.onMat && !athlete.recovering) {
                v.multiplyScalar(1 / dt);
                if (foot.y < 0.115 && Math.hypot(v.x, v.z) > 1.25) {
                    v.setY(0).clampLength(0, 3).multiplyScalar(-0.36).setY(0.15);
                    this.#emit(now, foot, v, 0xf7e5bf, 0.045, 0.11, 195, 0);
                    t.next[i] = now + 80;
                } else if (foot.y > 0.35 && v.lengthSq() > 12) {
                    // Trace the actual path of a lifted or swept leg.
                    this.#emit(now, prev, v.multiplyScalar(0.12), 0xffefc3, 0.018, 0.12, 128, 0);
                    t.next[i] = now + 22;
                }
            }
            prev.copy(foot);
        }
    }
    update(pose, now) {
        if (reduced.matches) {
            if (this.lastTime !== undefined) this.reset();
            return;
        }
        const dt = now - (this.lastTime ?? now);
        this.lastTime = now;
        for (const [i, t] of this.#tracks.entries()) {
            this.#observe(
                t,
                i ? pose.opponent : pose.player,
                i ? pose.ippons : pose.opponentIppons,
                pose.landingImpulse[i] / pose.ipponImpulse,
                now,
                dt * 0.001,
            );
            const age = (now - t.start) / 440;
            t.wave.visible = age < 1;
            if (t.wave.visible) {
                t.wave.scale.setScalar((0.7 + 2.7 * (1 - (1 - age) ** 3)) * t.power);
                t.wave.material.opacity = (1 - age) ** 1.5;
            }
        }
        const mesh = this.#batch,
            stamp = this.#stamp;
        mesh.count = 0;
        for (const p of this.#pool) {
            if (now >= p.end) continue;
            const sec = (now - p.start) * 0.001,
                fade = (p.end - now) / (p.end - p.start);
            stamp.position.copy(p.position).addScaledVector(p.velocity, sec);
            stamp.position.y -= 0.5 * p.gravity * sec * sec;
            if (stamp.position.y < surface) continue;
            this.#direction.copy(stamp.position).add(p.velocity);
            this.#direction.y -= p.gravity * sec;
            stamp.lookAt(this.#direction);
            stamp.scale.set(p.width * fade, p.width * fade, p.length * fade);
            stamp.updateMatrix();
            mesh.setMatrixAt(mesh.count, stamp.matrix);
            mesh.setColorAt(mesh.count++, this.#tint.setHex(p.color));
        }
        mesh.visible = mesh.count > 0;
        if (mesh.visible) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
}
