import { RackTravel } from './rack-travel.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { BOARD_START as START_COUNT, BOARD_LIMIT as LIMIT, MOVING_COUNT, MOVING_STANDOFF, RACK } from './board-spec.js';
const HALF_DEPTH = 0.009;
const WORK = 5;
const UP = new Vector3(0, 1, 0);

// A fixed pad has no solver mass to yield to the foot. Query its actual shape,
// spend the incoming normal energy once and turn the first survivor solid.
export class BoardRack {
    body;
    ready = true;
    #travel;
    #yaw = 0;
    #inward = new Vector3(1, 0, 0);
    #rotation = new Quaternion();
    get last() {
        return this.#last;
    }
    #streak = 0;
    #misses = 0;
    #block;
    #slab = new RAPIER.Cuboid(HALF_DEPTH, RACK.height / 2, RACK.width / 2);
    #count;
    #best;
    #energy = 0;
    #last = null;
    #swing;
    #origin;
    #centres = Array.from({ length: LIMIT }, (_, i) => ({
        x: RACK.x + HALF_DEPTH + i * RACK.spacing,
        y: RACK.y,
        z: RACK.z,
    }));

    // Only feet meet the unbroken board. The extra torso group is used by
    // the stationary stand; a moving rack has no full-width approach wall.
    static collisionGroups(i) {
        return i < 2 ? 0x1000e : i === 5 || i === 8 ? 0x10016 : 0x10006;
    }
    constructor(world, best = 0, moving = false) {
        if (moving) this.#travel = new RackTravel();
        this.#best = Number.isSafeInteger(best) && best > 0 ? (moving ? best : Math.min(best, LIMIT)) : 0;
        this.#count = this.#nextCount();
        const body = moving ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.fixed();
        this.body = world.createRigidBody(body.setTranslation(RACK.x, RACK.y, RACK.z));
        // Only the stationary stand has a hard approach stop. The travelling
        // rack must leave an open path to its other side and never tow a player.
        if (!moving)
            world.createCollider(
                RAPIER.ColliderDesc.cuboid(0.06, 2, 4)
                    .setTranslation(RACK.x - 0.25, 2, 0)
                    .setCollisionGroups(0x80001),
            );
        this.#block = world.createCollider(
            RAPIER.ColliderDesc.cuboid(0.25, RACK.height / 2, RACK.width / 2)
                .setFriction(0.25)
                .setCollisionGroups(0x100001)
                .setEnabled(false),
        );
    }
    approach(x, input, z = 0) {
        if (this.#travel) {
            const center = this.body.translation();
            const dx = center.x - x,
                dz = center.z - z;
            const gap = Math.hypot(dx, dz);
            if (gap < 0.025) return input;
            const closing = (input.x * dx + input.z * dz) / gap;
            // Keep circling and retreat at full speed, damping only the final
            // inward step. The stand has no preferred world-space approach side.
            const factor = Math.max(0, Math.min(1, (gap - (MOVING_STANDOFF - 0.1)) / 0.28));
            if (factor === 1 || closing <= 0) return input;
            const brake = (closing * (1 - factor)) / gap;
            return { ...input, x: input.x - dx * brake, z: input.z - dz * brake };
        }
        if (input.x <= 0) return input;
        const factor = Math.max(0, Math.min(1, (RACK.x - x - 0.62) / 0.17));
        return factor === 1 ? input : { ...input, x: input.x * factor };
    }
    advance(dt, stage = 1, root) {
        if (!this.#travel || !this.ready) return;
        const center = this.#travel.step(dt, stage);
        this.body.setNextKinematicTranslation(center);
        const dx = center.x - root.x,
            dz = center.z - root.z;
        if (Math.hypot(dx, dz) < 0.025) return;
        const delta = Math.atan2(-dz, dx) - this.#yaw;
        // Unwrap at +/- PI so the camera sees one continuous bearing.
        this.#yaw += Math.atan2(Math.sin(delta), Math.cos(delta));
        this.#rotation.setFromAxisAngle(UP, this.#yaw);
        this.#inward.set(Math.cos(this.#yaw), 0, -Math.sin(this.#yaw));
        this.body.setNextKinematicRotation(this.#rotation);
    }
    #axial(v) {
        return this.#inward.x * v.x + this.#inward.z * v.z;
    }
    miss() {
        if (!this.#travel) return;
        this.#misses++;
        this.#streak = 0;
    }
    #nextCount() {
        if (this.#travel) return MOVING_COUNT;
        return Math.max(START_COUNT, Math.min(LIMIT, this.#best + 1));
    }
    strike(a, foot, incoming, root, time) {
        if (this.#swing !== a.id) {
            this.#swing = a.id;
            this.#origin = { x: root.x, z: root.z };
        }
        if (a.hit && (this.ready || this.#last.finished)) return null;
        const speed = this.#axial(incoming);
        if (a.phase < 0.34 || a.phase > a.clip.contact + 0.1 || speed <= 0.45) {
            if (a.hit) this.#last = { ...this.#last, finished: true };
            return null;
        }

        const center = this.#travel ? this.body.translation() : RACK;
        const collider = foot.collider(0);
        const { x: nx, z: nz } = this.#inward;
        let index = a.hit ? this.#last.score : 0;
        let hit = null;
        while (index < this.#count) {
            // Repeat within a substep: fast feet can reach two adjacent sheets.
            // The next sheet is never credited until its own volume is touched.
            const surface = this.#centres[index];
            const depth = index * RACK.spacing;
            if (this.#travel) {
                surface.x = center.x + nx * (HALF_DEPTH + depth);
                surface.z = center.z + nz * (HALF_DEPTH + depth);
            }
            surface.y = center.y;
            const contact = collider.contactShape(this.#slab, surface, this.#rotation, 0);
            if (!contact) break;
            // Face depth is local +X; the orthogonal vector (-nz,0,nx) is local +Z.
            const offset = nx * (contact.point2.z - center.z) - nz * (contact.point2.x - center.x);
            const point = {
                x: center.x + nx * depth - nz * offset,
                y: contact.point2.y,
                z: center.z + nz * depth + nx * offset,
            };
            if (!a.hit && !hit) {
                if (
                    this.#axial(contact.normal2) >= -0.15 ||
                    (this.#travel && (this.#axial(foot.linvel()) <= 0.45 || this.#axial(root) >= this.#axial(center)))
                )
                    break;
                this.ready = false;
                this.#energy = 0.5 * foot.mass() * speed ** 2;
                this.#last = {
                    id: (this.#last?.id ?? 0) + 1,
                    ...(this.#travel
                        ? { center: { x: center.x, y: center.y, z: center.z, yaw: this.#yaw }, streak: 0 }
                        : {}),
                    score: 0,
                    total: this.#count,
                    point,
                    time,
                    record: false,
                    origin: this.#origin,
                    marks: [],
                    stop: null,
                    finished: false,
                };
                hit = { point, speed, impulse: 0, incoming };
            }
            // Near a supporting edge less of the panel flexes. The same impact
            // therefore propagates through fewer sheets than a centred one.
            const edge = Math.max(
                Math.abs(point.y - center.y) / (RACK.height / 2),
                Math.abs(offset) / (RACK.width / 2),
            );
            const cost = WORK * (1 + 1.5 * edge ** 2);
            const broken = this.#energy >= cost;
            const remaining = Math.max(0, this.#energy - cost);
            const impulse = Math.min(
                foot.mass() * Math.max(0, this.#axial(foot.linvel())),
                Math.sqrt(2 * foot.mass()) * (Math.sqrt(this.#energy) - Math.sqrt(remaining)),
            );
            foot.applyImpulse(this.#inward.clone().multiplyScalar(-impulse), true);
            if (hit) hit.impulse += impulse;
            this.#energy = remaining;
            if (!broken) {
                if (this.#travel && index === 0) this.#streak = 0;
                this.#last = { ...this.#last, stop: point, finished: true };
                if (this.#travel) this.#block.setRotation(this.#rotation);
                this.#block.setTranslation({
                    x: center.x + nx * (depth + 0.25),
                    y: center.y,
                    z: center.z + nz * (depth + 0.25),
                });
                this.#block.setEnabled(true);
                break;
            }
            index++;
            if (this.#travel && index === 1) this.#streak++;
            const value = this.#travel ? this.#streak : index;
            this.#last = {
                ...this.#last,
                score: index,
                marks: [...this.#last.marks, { ...point, time }],
                ...(this.#travel ? { streak: this.#streak } : {}),
                record: this.#last.record || value > this.#best,
                finished: index === this.#count,
            };
            this.#best = Math.max(this.#best, value);
        }
        return hit;
    }
    rearm(phase) {
        if (this.ready || (phase > 0 && phase < 0.86)) return false;
        this.#block.setEnabled(false);
        this.ready = true;
        this.#travel?.resume(this.#last.score > 0);
        this.#count = this.#nextCount();
        if (!this.#last.finished) this.#last = { ...this.#last, finished: true };
        return true;
    }
    snapshot() {
        const center = this.#travel ? this.body.translation() : RACK;
        return {
            ...RACK,
            ...(this.#travel
                ? {
                      moving: true,
                      yaw: this.#yaw,
                      x: center.x,
                      y: center.y,
                      z: center.z,
                      streak: this.#streak,
                      misses: this.#misses,
                      destination: this.#travel.destination,
                      travelling: this.#travel.travelling,
                  }
                : {}),
            count: this.#count,
            broken: this.ready ? 0 : this.#last.score,
            best: this.#best,
            attempt: this.#last?.id ?? 0,
            last: this.#last,
            ready: this.ready,
        };
    }
}
