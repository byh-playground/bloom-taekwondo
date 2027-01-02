import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 as V } from 'three';
import { SwordLab, HZ, GUARD, LENGTH } from './world.js';
import { EdgeSweep, MIN_EDGE_SPEED } from './contact.js';
import { FruitShape } from './fruit-shape.js';
import { BladeGeometry } from './geometry.js';

const stages = [
    { radius: 0.28, skin: 0xc63b26, flesh: 0xffe9bb, kind: 'fixed', name: '사과' },
    { radius: 0.18, skin: 0xffa01c, flesh: 0xffcf54, bare: true, kind: 'fixed', name: '귤' },
    { radius: 0.38, skin: 0x357c3d, flesh: 0xef4f64, striped: true, bare: true, kind: 'fixed', name: '수박' },
    [
        { radius: 0.17, skin: 0xffa01c, flesh: 0xffcf54, bare: true, kind: 'fixed', name: '귤', offset: -0.2 },
        { radius: 0.17, skin: 0xb9ca49, flesh: 0xffffc9, kind: 'fixed', name: '배', offset: 0.2 },
    ],
    { radius: 0.23, skin: 0xb9ca49, flesh: 0xffffc9, kind: 'moving', name: '배' },
    { radius: 0.18, skin: 0xffa01c, flesh: 0xffcf54, bare: true, kind: 'moving', name: '귤' },
    { radius: 0.32, skin: 0x357c3d, flesh: 0xef4f64, striped: true, bare: true, kind: 'moving', name: '수박' },
    { radius: 0.25, skin: 0xc63b26, flesh: 0xffe9bb, kind: 'falling', name: '사과' },
    { radius: 0.18, skin: 0xb9ca49, flesh: 0xffffc9, kind: 'falling', name: '배' },
    { radius: 0.34, skin: 0x357c3d, flesh: 0xef4f64, striped: true, bare: true, kind: 'falling', name: '수박' },
];
const total = stages.flat().length;

// The steel edge still needs a committed, correctly oriented, fast stroke.
// Fruit flesh is not a reinforced human segment: after the blade centreline
// penetrates a full visible half blade-width, the plane has passed into the
// rind and made a real slice. A shallow touch or side-on motion is not a cut.
// The minimum follows the shared visible blade width.
export class FruitEdgeSweep extends EdgeSweep {
    accepts({ speed, alignment, incidence, depth, radius }) {
        const edgeHalfWidth = BladeGeometry.width / 2;
        return (
            speed >= MIN_EDGE_SPEED &&
            alignment >= 0.68 &&
            incidence >= 0.42 &&
            depth >= edgeHalfWidth &&
            depth < radius + 1e-6
        );
    }
}

class FruitTarget {
    constructor(world, recipe, id, center) {
        this.world = world;
        this.recipe = recipe;
        this.id = id;
        this.center = center;
        center.z += recipe.offset ?? 0;
        if (recipe.kind === 'falling') center.y = recipe.radius;
        this.ageMs = 0;
        this.launchMs = 1370;
        this.body = world.createRigidBody(
            RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(center.x, center.y, center.z),
        );
        // The swept blade is already the authoritative edge. Its measuring
        // collider does not exert a solver force until physical pieces exist.
        world.createCollider(RAPIER.ColliderDesc.capsule(0, recipe.radius).setCollisionGroups(0), this.body);
    }
    step() {
        this.ageMs += 1000 / HZ;
        const p = this.center.clone();
        if (this.recipe.kind === 'moving') p.z += Math.sin(this.ageMs / 550) * 0.62;
        if (this.recipe.kind === 'falling') {
            const t = Math.min(this.launchMs, this.ageMs % 1900) / 1000;
            p.y = this.recipe.radius + 4.905 * t * (this.launchMs / 1000 - t);
        }
        this.body.setNextKinematicTranslation(p);
    }
    contact(blade) {
        const attack = blade.attack;
        if (this.attack !== attack) {
            this.attack = attack;
            this.sweep = new FruitEdgeSweep(GUARD, LENGTH, HZ);
        }
        return this.sweep.sample(blade, !!attack.stroke?.active, null, [this.body]);
    }
    split(hit) {
        const center = new V().copy(this.body.translation());
        const q = new Quaternion().copy(this.body.rotation());
        const inv = q.clone().invert();
        this.point = hit.pos.clone().sub(center).applyQuaternion(inv);
        this.normal = hit.normal.clone().applyQuaternion(inv);
        const velocity = new V().copy(this.body.linvel()).clampLength(0, 3);
        const shape = FruitShape.cut(this.recipe.radius, this.point, this.normal);
        this.pieces = shape.map(({ skin, flesh }, i) => {
            const body = this.world.createRigidBody(
                RAPIER.RigidBodyDesc.dynamic()
                    .setTranslation(center.x, center.y, center.z)
                    .setRotation(q)
                    .setCcdEnabled(true),
            );
            const vertices = new Float32Array(skin.length + flesh.length);
            vertices.set(skin);
            vertices.set(flesh, skin.length);
            const collider = RAPIER.ColliderDesc.convexHull(vertices);
            if (!collider) throw new Error('Invalid fruit slice hull');
            this.world.createCollider(
                collider.setDensity(300).setFriction(0.48).setRestitution(0.22).setCollisionGroups(0x100002),
                body,
            );
            body.setLinvel(
                velocity
                    .clone()
                    .addScaledVector(hit.normal, i ? 0.9 : -0.9)
                    .addScaledVector(hit.drive, 0.6),
                true,
            );
            body.setAngvel(new V(2, i ? -3 : 3, i ? 2 : -2), true);
            return body;
        });
        this.world.removeRigidBody(this.body);
        this.body = null;
    }
    dispose() {
        if (this.body) this.world.removeRigidBody(this.body);
        for (const body of this.pieces ?? []) this.world.removeRigidBody(body);
    }
    snapshot() {
        const pose = (body) => [body.translation(), body.rotation()];
        return {
            ...this.recipe,
            id: this.id,
            remaining: Math.max(0, 6500 - this.ageMs),
            whole: this.body ? pose(this.body) : null,
            pieces: this.pieces?.map(pose),
            point: this.point,
            normal: this.normal,
        };
    }
}

export class FruitLab extends SwordLab {
    index = 0;
    serialFruit = 0;
    fruits = [];
    wait = 0;
    finished = false;
    get ended() {
        return this.finished;
    }
    constructor() {
        super({ sparring: false });
        // The inherited practice rig supplies the existing aim reference.
        // There is no opponent collider, blade, or score in this mode.
        for (const body of this.actors[1].bodies) body.collider(0).setCollisionGroups(0x40002);
        this.spawn();
    }
    spawn() {
        const stage = stages[this.index];
        if (!stage) {
            this.finished = true;
            return;
        }
        const center = new V().copy(this.actors[1].bodies[1].translation());
        this.fruits = [stage]
            .flat()
            .map((recipe) => new FruitTarget(this.world, recipe, ++this.serialFruit, center.clone()));
        this.wait = 0;
    }
    contact(blade) {
        const a = blade.attack;
        if (!a) return;
        if (!a.hit) {
            for (const fruit of this.fruits) {
                if (!fruit.body || fruit.ageMs >= 6500) continue;
                const hit = fruit.contact(blade);
                if (!hit) continue;
                fruit.split(hit);
                this.score[0]++;
                this.result = {
                    id: ++this.serial,
                    pos: hit.pos,
                    metrics: hit,
                    at: this.elapsed,
                    victim: 1,
                    kind: a.stroke?.kind,
                    label: fruit.recipe.name + ' 베기 성공',
                };
                this.pause = Math.round(0.08 * HZ);
            }
            a.hit = this.fruits.every((fruit) => !fruit.body);
        }
        if (a.stroke ? a.stroke.done() : true) {
            const brush = this.fruits.find((f) => f.body && f.attack === a && f.sweep.best);
            if (brush && !this.fruits.some((f) => f.attack === a && f.pieces)) {
                this.result = { id: ++this.serial, label: '스침 · 잘리지 않음' };
            }
            blade.attack = null;
        }
    }
    step(move) {
        if (this.finished) return;
        if (!this.pause) for (const fruit of this.fruits) if (fruit.body) fruit.step();
        super.step(move);
        // Do not leave an expired target visible yet immune during the
        // post-result interval. Only actual cut pieces linger.
        for (const fruit of this.fruits) {
            if (fruit.body && fruit.ageMs >= 6500) {
                fruit.dispose();
                fruit.body = null;
                fruit.expired = true;
            }
        }
        if (this.fruits.every((fruit) => !fruit.body)) {
            this.wait += 1000 / HZ;
            if (this.wait >= 800) {
                for (const fruit of this.fruits) fruit.dispose();
                this.fruits = [];
                this.index++;
                this.spawn();
            }
        }
    }
    snapshot() {
        return {
            ...super.snapshot(),
            fruit: {
                target: (this.fruits.find((f) => f.body) ?? this.fruits.find((f) => !f.expired))?.snapshot(),
                targets: this.fruits.filter((f) => !f.expired).map((f) => f.snapshot()),
                index: Math.min(this.index + 1, stages.length),
                total,
                cuts: this.score[0],
                finished: this.finished,
            },
        };
    }
}
