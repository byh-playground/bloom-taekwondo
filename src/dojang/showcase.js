import * as three from 'three';
import rapier from '@dimforge/rapier3d-compat';
import { createMotionActor } from '../../sdk/motion-matching.js';
import data from '../controller.json' with { type: 'json' };
import { CLIPS } from '../clips.js';
import { NeckPoseProjection } from '../rig.js';
export class Demonstration {
    #world;
    #neckPose = new NeckPoseProjection();
    #actor;
    #label;
    #remaining = 0;
    #done = false;
    constructor(index) {
        this.#world = new rapier.World({ x: 0, y: -9.81, z: 0 });
        this.#world.timestep = 1 / data.model.driveHz;
        this.#actor = createMotionActor({
            world: this.#world,
            rapier,
            three,
            model: data.model,
            origin: [-0.55, 0, 0],
        });
        const { id } = this.#actor.start(data.goals[index % data.goals.length]);
        this.#label = CLIPS.find((c) => c.id === id).label;
    }
    dispose() {
        this.#world.free();
    }
    get done() {
        return this.#done;
    }
    step(dt) {
        this.#remaining += Math.min(0.1, dt) * 0.56;
        while (!this.#done && this.#remaining >= this.#world.timestep) {
            this.#done = this.#actor.step().done;
            this.#world.step();
            this.#remaining -= this.#world.timestep;
        }
        return {
            label: this.#label,
            parts: this.#neckPose.project(
                this.#actor.bodies.map((b) => [b.translation(), b.rotation()]),
                data.model.rig[1].length,
                data.model.rig[2].length,
            ),
        };
    }
}
