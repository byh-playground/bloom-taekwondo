import * as T from 'three';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const light = { transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false };
const rows = 12,
    columns = 4;

// The bright outer edge and translucent inner sweep share the same strip.
// Sample the recorded pose clock, including during slow motion.
class Sweep extends T.Mesh {
    constructor(color) {
        const g = new T.BufferGeometry(),
            indices = [];
        for (let i = 0; i < rows - 1; i++)
            for (let j = 0; j < columns - 1; j++) {
                const a = i * columns + j,
                    b = a + columns;
                indices.push(a, b, b + 1, a, b + 1, a + 1);
            }
        g.setIndex(indices);
        for (const key of ['position', 'color'])
            g.setAttribute(
                key,
                new T.BufferAttribute(new Float32Array(rows * columns * 3), 3).setUsage(T.DynamicDrawUsage),
            );
        super(g, new T.MeshBasicMaterial({ ...light, side: T.DoubleSide, vertexColors: true }));
        this.material.forceSinglePass = true;
        this.tint = new T.Color(color);
        this.frustumCulled = false;
        this.samples = [];
        this.point = new T.Vector3();
    }
    update(blade, tick, activeOnly = false) {
        const samples = this.samples;
        if (!blade || reduced.matches) samples.length = 0;
        else if (blade.cutting || (!activeOnly && blade.phase === 'swing' && blade.target)) {
            const heavy = blade.kind === 'heavy';
            if (tick !== samples.at(-1)?.tick) {
                if (tick - samples.at(-1)?.tick > 4) samples.length = 0;
                samples.push({ tick, hand: blade.hand, tip: blade.tip, heavy });
            }
        }
        const span = activeOnly ? 4 : samples.at(-1)?.heavy ? 10 : 6;
        while (samples.length && tick - samples[0].tick > span) samples.shift();
        this.visible = samples.length > 1;
        if (!this.visible) return;
        const { position, color } = this.geometry.attributes;
        for (const [i, s] of samples.entries()) {
            const fade = (1 - (tick - s.tick) / span) ** 1.6;
            const root = s.heavy ? 0.16 : 0.42;
            for (let j = 0; j < columns; j++) {
                const index = i * columns + j;
                const p = this.point.copy(s.hand).lerp(s.tip, [root, 0.82, 0.967, 1][j]);
                const k = fade * [0, 0.23, 0.92, 0.08][j],
                    white = j === 2 ? 0.44 * fade : 0;
                position.setXYZ(index, p.x, p.y, p.z);
                color.setXYZ(index, this.tint.r * k + white, this.tint.g * k + white, this.tint.b * k + white);
            }
        }
        this.geometry.setDrawRange(0, (samples.length - 1) * (columns - 1) * 6);
        position.needsUpdate = color.needsUpdate = true;
    }
}

export class SteelEffects {
    trails = [new Sweep(0x64ffed), new Sweep(0xff924c)];
    streaks = new T.InstancedMesh(
        new T.OctahedronGeometry(1),
        new T.MeshBasicMaterial({ ...light, depthTest: false }),
        30,
    );
    stamp = new T.Object3D();
    velocity = new T.Vector3();
    axis = new T.Vector3();
    tint = new T.Color();
    constructor(scene) {
        this.streaks.frustumCulled = false;
        this.streaks.renderOrder = 10;
        this.streaks.instanceMatrix.setUsage(T.DynamicDrawUsage);
        scene.add(...this.trails, this.streaks);
        this.reset();
    }
    reset() {
        for (const trail of this.trails) trail.samples.length = 0;
        this.streaks.visible = false;
        this.id = undefined;
    }
    record(state) {
        const tick = state.tick;
        this.trails[0].update(state, tick, !!state.fruit);
        this.trails[1].update(state.opponent, tick);
    }
    update(state, camera) {
        const { tick, result } = state;
        const mesh = this.streaks;
        mesh.visible = false;
        if (!result?.pos || reduced.matches) return;
        if (result.id !== this.id) {
            this.id = result.id;
            this.start = tick;
        }
        const clash = !!result.impulse;
        const parry = clash && result.label === '쳐내기';
        const age = (tick - this.start) / 60,
            fade = 1 - age / (parry ? 0.34 : clash ? 0.3 : 0.28);
        if (fade <= 0 || age < 0) return;
        const power = clash
            ? T.MathUtils.clamp(0.72 + result.impulse * 0.25, 0.75, 1.35)
            : result.kind === 'heavy'
              ? 1.18
              : 0.87;
        const { stamp, velocity, axis } = this;
        // Clash scatters hot filings. A cut leaves a narrow streak along
        // the measured direction of travel, seen from any replay camera.
        if (result.metrics?.drive) axis.copy(result.metrics.drive).normalize();
        else axis.set(1, 0, 0).applyQuaternion(camera.quaternion);
        mesh.count = parry ? 28 : clash ? 19 : 10;
        for (let i = 0; i < mesh.count; i++) {
            const a = i * 2.4;
            velocity.set(Math.cos(a), Math.sin(a), Math.sin(a * 1.73) * 0.6);
            if (clash) velocity.applyQuaternion(camera.quaternion);
            else velocity.multiplyScalar(0.24).addScaledVector(axis, i % 2 ? 1 : -1);
            velocity.normalize().multiplyScalar((1.35 + (i % 7) * 0.4) * power);
            stamp.position.copy(result.pos).addScaledVector(velocity, age + 0.018);
            stamp.position.y -= age * age * 3.9;
            velocity.y -= 7.8 * age;
            stamp.lookAt(velocity.add(stamp.position));
            const width = (i < 2 ? 0.042 : 0.021) * fade * power;
            stamp.scale.set(width, width, (i < 2 ? 0.34 : 0.078 + (i % 4) * 0.024) * fade * power);
            stamp.updateMatrix();
            mesh.setMatrixAt(i, stamp.matrix);
            this.tint.setHex(i % 4 === 0 ? 0xfff8db : parry ? 0x79efff : clash ? 0xffaa39 : 0xffdb81);
            mesh.setColorAt(i, this.tint);
        }
        // A short line of light remains at contact while the fragments separate.
        for (let i = 0; i < 2; i++) {
            stamp.position.copy(result.pos);
            stamp.quaternion.copy(camera.quaternion);
            const cutAngle = Math.atan2(
                axis.dot(velocity.set(0, 1, 0).applyQuaternion(camera.quaternion)),
                axis.dot(velocity.set(1, 0, 0).applyQuaternion(camera.quaternion)),
            );
            stamp.rotateZ((clash ? 0.62 : cutAngle) + (i * Math.PI) / 2);
            const length = i === 0 ? (parry ? 0.67 : 0.49) : clash ? 0.32 : 0.13;
            stamp.scale.set(length * power * fade, 0.045 * fade * fade, 0.02 * fade);
            stamp.updateMatrix();
            mesh.setMatrixAt(mesh.count, stamp.matrix);
            mesh.setColorAt(mesh.count++, this.tint.setHex(0xfffce0));
        }
        mesh.visible = true;
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
        mesh.material.opacity = fade;
    }
}
