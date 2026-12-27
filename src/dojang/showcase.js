import * as three from 'three';
import rapier from '@dimforge/rapier3d-compat';
import { createMotionActor } from '../../sdk/motion-matching.js';
import data from '../controller.json' with { type: 'json' };
import { limitNeck } from '../rig.js';
import { CLIPS } from '../clips.js';
export function demonstration(index) {
    const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / data.model.driveHz;
    const actor = createMotionActor({ world, rapier, three, model: data.model, origin: [-0.55, 0, 0] });
    const { id } = actor.start(data.goals[index % data.goals.length]);
    const label = CLIPS.find((c) => c.id === id).label;
    let remaining = 0,
        done = false;
    return {
        dispose: () => world.free(),
        get done() {
            return done;
        },
        step(dt) {
            remaining += Math.min(0.1, dt) * 0.56;
            while (!done && remaining >= world.timestep) {
                done = actor.step().done;
                world.step();
                remaining -= world.timestep;
            }
            return {
                label,
                parts: limitNeck(
                    actor.bodies.map((b) => [b.translation(), b.rotation()]),
                    data.model.rig[1].length,
                    data.model.rig[2].length,
                ),
            };
        },
    };
}
