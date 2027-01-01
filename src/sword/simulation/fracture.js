import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V, Quaternion } from 'three';
import { SliceMesh } from './slice.js';
import { HZ } from '../../shared/physics/athlete.js';

// Pelvis, spine, head, then both legs and both arms in RigPose order.
const parents = [-1, 0, 1, 0, 3, 4, 0, 6, 7, 1, 9, 10, 1, 12, 13];
class Fragment {
    constructor(world, piece, side, cut, blade) {
        this.bones = piece.bones;
        const byPart = new Map();
        const sign = side ? 1 : -1;
        const detached = cut.part >= 3 && side === 1;
        const force = Math.min(3.6, cut.speed * 0.19);
        for (const bone of this.bones) {
            byPart.set(bone.part, bone);
            const { points, center } = bone;
            const data = new Float32Array(points.length * 3);
            points.forEach((p, i) =>
                p
                    .clone()
                    .sub(center)
                    .toArray(data, i * 3),
            );
            const hull = points.length > 3 ? RAPIER.ColliderDesc.convexHull(data) : null;
            const body = world.createRigidBody(
                RAPIER.RigidBodyDesc.dynamic()
                    .setTranslation(center.x, center.y, center.z)
                    .setCcdEnabled(true)
                    .setAngularDamping(2.5),
            );
            bone.body = body;
            // A tiny grazing sliver may have no volume at float precision.
            const desc = hull ?? RAPIER.ColliderDesc.ball(0.012);
            const collider = world.createCollider(
                desc.setDensity(560).setFriction(0.74).setRestitution(0.12).setCollisionGroups(0x100012),
                body,
            );
            if (body.mass() < 0.08) collider.setMass(0.08);
            const inherited = new V().copy(blade.foe.bodies[bone.part].velocityAtPoint(center)).clampLength(0, 3);
            const falloff = Math.max(0.12, 1 - center.distanceTo(cut.point));
            const weight = detached ? 1 : cut.part >= 3 ? falloff * 0.36 : falloff * 0.88;
            const velocity = inherited
                .addScaledVector(cut.drive, force * weight)
                .addScaledVector(cut.normal, sign * force * weight * 0.78);
            body.setLinvel(velocity, true);
            body.setAngvel(
                cut.normal
                    .clone()
                    .cross(cut.drive)
                    .multiplyScalar(sign * force * weight * 1.8),
                true,
            );
        }
        for (const child of this.bones) {
            const parent = byPart.get(parents[child.part]);
            if (!parent) continue;
            // Retain joints only on the side that still has their shared seam.
            const pivot = new V();
            let count = 0;
            for (const { point, indices: ids } of piece.weights.values()) {
                if (ids.has(child.index) && ids.has(parent.index)) {
                    pivot.add(point);
                    count++;
                }
            }
            if (count) pivot.multiplyScalar(1 / count);
            else if ([5, 8, 11, 14].includes(child.part)) pivot.copy(child.center).lerp(parent.center, 0.26);
            else continue;
            const joint = RAPIER.JointData.spherical(pivot.clone().sub(parent.center), pivot.clone().sub(child.center));
            world.createImpulseJoint(joint, parent.body, child.body, true).setContactsEnabled(false);
        }
    }
    transforms() {
        return this.bones.map(({ center, body }) => [body.translation(), body.rotation(), center]);
    }
}

// Keep the retained surface attached to the live motor-driven rig.
// Its vertices were baked in world space at contact, so apply only
// the change in each bone's transform since that frame.
class LivingFragment {
    constructor(piece, actor, parts, part) {
        this.actor = actor;
        this.bones = piece.bones;
        const base = part < 12 ? 9 : 12;
        for (const bone of this.bones) {
            const index = bone.part >= part && bone.part < base + 3 ? (part === base ? 1 : part - 1) : bone.part;
            bone.driver = index;
            bone.origin = new V().copy(parts[index][0]);
            bone.inverse = new Quaternion().copy(parts[index][1]).invert();
            bone.body = actor.bodies[index];
        }
    }
    transforms() {
        const pose = this.actor.snapshot().parts;
        return this.bones.map(({ driver, origin, inverse }) => [
            pose[driver][0],
            new Quaternion().copy(pose[driver][1]).multiply(inverse),
            origin,
        ]);
    }
}
export class Fracture {
    age = 0;
    constructor(world, blade, hit, victim, parts, previous) {
        this.victim = victim;
        this.parts = parts;
        const part = hit.part;
        this.part = part;
        this.live = part >= 9 && !previous;
        this.arm = part < 12 ? 'right' : 'left';
        const point = new V().copy(hit.pos);
        this.speed = hit.speed;
        this.drive = hit.drive;
        const normal = hit.normal.clone();
        if (normal.lengthSq() < 1e-6) normal.copy(blade.attack.center).cross(blade.attack.axis);
        normal.normalize();
        const center = new V().copy(parts[part][0]);

        let mesh = new SliceMesh(parts, part, point, normal, previous);
        if (mesh.halves.some((h) => !h.surfaces.has(-1))) mesh = new SliceMesh(parts, part, center, normal, previous);
        this.normal = mesh.normal;
        this.point = mesh.point;
        const pieces = mesh.pieces();
        this.surfaces = pieces.map((piece) => piece.surfaces);
        this.fragments = pieces.map((piece, side) =>
            this.live && side === 0
                ? new LivingFragment(piece, blade.foe, parts, part)
                : new Fragment(world, piece, side, this, blade),
        );
        let largest = 0;
        this.fragments.forEach((fragment, side) =>
            fragment.bones.forEach((bone, index) => {
                if (bone.part === 2 && bone.points.length > largest) {
                    this.head = [side, index];
                    largest = bone.points.length;
                }
            }),
        );
    }
    rebind(world, age) {
        this.age = age;
        for (const fragment of this.fragments)
            for (const bone of fragment.bones) bone.body = world.getRigidBody(bone.body.handle);
    }
    get finished() {
        return !this.live && this.age >= Math.round(HZ * 1.6);
    }
    snapshot() {
        return {
            head: this.head,
            victim: this.victim,
            part: this.part,
            point: this.point,
            normal: this.normal,
            drive: this.drive,
            seconds: this.age / HZ,
            // Three's quaternion accessors do not survive worker structured cloning.
            transforms: this.fragments.map((f) =>
                f.transforms().map(([position, { x, y, z, w }, origin]) => [position, { x, y, z, w }, origin]),
            ),
        };
    }
}
