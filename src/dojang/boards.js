import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { BOARD_START as START_COUNT, BOARD_LIMIT as LIMIT, RACK } from './board-spec.js';
const HALF_DEPTH = 0.009;
const WORK = 5;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

// A fixed pad has no solver mass to yield to the foot. Query its actual shape,
// spend the incoming normal energy once and turn the first survivor solid.
export class BoardRack {
    body;
    ready = true;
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

    // The pelvis and torso stay on the approach side. Only feet meet the
    // unbroken board; the rig's default floor and self-collision masks remain.
    static collisionGroups(i) {
        return i < 2 ? 0x1000e : i === 5 || i === 8 ? 0x10016 : 0x10006;
    }
    constructor(world, best = 0) {
        this.#best = Number.isInteger(best) ? Math.max(0, Math.min(best, LIMIT)) : 0;
        this.#count = this.#nextCount();
        this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(RACK.x, RACK.y, RACK.z));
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
    approach(x, input) {
        if (input.x <= 0) return input;
        const factor = Math.max(0, Math.min(1, (RACK.x - x - 0.62) / 0.17));
        return factor === 1 ? input : { ...input, x: input.x * factor };
    }
    #nextCount() {
        return Math.max(START_COUNT, Math.min(LIMIT, this.#best + 1));
    }
    strike(a, foot, incoming, root, time) {
        if (this.#swing !== a.id) {
            this.#swing = a.id;
            this.#origin = { x: root.x, z: root.z };
        }
        if (a.hit && (this.ready || this.#last.finished)) return null;
        if (a.phase < 0.34 || a.phase > a.clip.contact + 0.1 || incoming.x <= 0.45) {
            if (a.hit) this.#last = { ...this.#last, finished: true };
            return null;
        }

        const collider = foot.collider(0);
        let index = a.hit ? this.#last.score : 0;
        let hit = null;
        while (index < this.#count) {
            // Repeat within a substep: fast feet can reach two adjacent sheets.
            // The next sheet is never credited until its own volume is touched.
            const surface = this.#centres[index];
            const contact = collider.contactShape(this.#slab, surface, IDENTITY, 0);
            if (!contact) break;
            const face = surface.x - HALF_DEPTH;
            const point = { x: face, y: contact.point2.y, z: contact.point2.z };
            if (!a.hit && !hit) {
                if (contact.normal2.x >= -0.15) break;
                this.ready = false;
                this.#energy = 0.5 * foot.mass() * incoming.x ** 2;
                this.#last = {
                    id: (this.#last?.id ?? 0) + 1,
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
                hit = { point, speed: incoming.x, impulse: 0, incoming };
            }
            // Near a supporting edge less of the panel flexes. The same impact
            // therefore propagates through fewer sheets than a centred one.
            const edge = Math.max(
                Math.abs(point.y - RACK.y) / (RACK.height / 2),
                Math.abs(point.z - RACK.z) / (RACK.width / 2),
            );
            const cost = WORK * (1 + 1.5 * edge ** 2);
            const broken = this.#energy >= cost;
            const remaining = Math.max(0, this.#energy - cost);
            const impulse = Math.min(
                foot.mass() * Math.max(0, foot.linvel().x),
                Math.sqrt(2 * foot.mass()) * (Math.sqrt(this.#energy) - Math.sqrt(remaining)),
            );
            foot.applyImpulse(new Vector3(-impulse, 0, 0), true);
            if (hit) hit.impulse += impulse;
            this.#energy = remaining;
            if (!broken) {
                this.#last = { ...this.#last, stop: point, finished: true };
                this.#block.setTranslation({ x: face + 0.25, y: RACK.y, z: RACK.z });
                this.#block.setEnabled(true);
                break;
            }
            index++;
            this.#last = {
                ...this.#last,
                score: index,
                marks: [...this.#last.marks, { ...point, time }],
                record: this.#last.record || index > this.#best,
                finished: index === this.#count,
            };
            this.#best = Math.max(this.#best, index);
        }
        return hit;
    }
    rearm(phase) {
        if (this.ready || (phase > 0 && phase < 0.86)) return false;
        this.#block.setEnabled(false);
        this.ready = true;
        this.#count = this.#nextCount();
        if (!this.#last.finished) this.#last = { ...this.#last, finished: true };
        return true;
    }
    snapshot() {
        return {
            ...RACK,
            count: this.#count,
            broken: this.ready ? 0 : this.#last.score,
            best: this.#best,
            attempt: this.#last?.id ?? 0,
            last: this.#last,
            ready: this.ready,
        };
    }
}
