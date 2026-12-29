import { reference, LIBRARY } from './reference.mjs';
import { RigPose, READY } from '../src/rig.js';
import { CLIPS } from '../src/clips.js';
import { trainMotionController, tuneMotionDrive } from '../sdk/motion-training.js';
import { createMotionActor } from '../sdk/motion-matching.js';
import rapier from '@dimforge/rapier3d-compat';
import * as three from 'three';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
class KickTraining {
    static flat(b) {
        return [...b.center.toArray(), ...b.rotation.toArray()];
    }
    static async run(width, latentSize, out, paths) {
        await READY;
        const canonical = CLIPS.map((c, i) => {
            const [x, y, z] = LIBRARY[i];
            return {
                id: c.id,
                durationMs: c.durationMs,
                goal: [x, y, z],
                frames: Array.from({ length: 101 }, (_, j) =>
                    RigPose.fromChannels(reference({ ...c, x, y, z }, j / 100), 1).flatMap(KickTraining.flat),
                ),
            };
        });

        const calibration = paths.length === 1 && paths[0] === '--calibration';
        const clips =
            paths.length && !calibration
                ? await Promise.all(paths.map(async (path) => JSON.parse(await readFile(path, 'utf8'))))
                : canonical;
        const rig = RigPose.fromChannels(reference({ ...CLIPS[0], x: 0, y: 0, z: 0 }, 0), 1).map((p, i) => ({
            name: 'body' + i,
            rest: KickTraining.flat(p),
            parent: p.parent,
            anchor: p.anchor.toArray(),
            length: p.length,
            radius: p.radius,
            mass: i < 2 ? 8 : 2,
        }));
        let model = trainMotionController(
            { rig, goals: ['x', 'y', 'z'], clips },
            { phaseLocked: !calibration, width: width || clips.length * 50, latentSize: latentSize || 32 },
        );
        const result = tuneMotionDrive(model, {
            rapier,
            three,
            createActor: createMotionActor,
            clips,
            candidates: calibration
                ? undefined
                : [
                      {},
                      { positionGain: 62, leadMs: 21 },
                      ...[95, 115].map((positionGain) => ({
                          positionGain,
                          damping: 1,
                          maxSpeed: 38,
                          rotationGain: 200,
                          maxAngularSpeed: 60,
                          angularBlend: 1,
                      })),
                  ],
        });
        model = JSON.parse(JSON.stringify(result.model));
        console.log('scores', result.scores, 'drive', model.drive);
        for (const c of clips) KickTraining.validate(model, c);
        await writeFile(out, JSON.stringify({ model, goals: clips.map((c) => c.goal) }));
    }
    static validate(model, c) {
        const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
        world.timestep = 1 / 120;
        try {
            const a = createMotionActor({ model, rapier, world, three });
            const m = a.start(c.goal);
            let err = 0,
                actual = 0,
                n = 0,
                done = false,
                peak = 0;
            for (let j = 0; j < Math.ceil(c.durationMs * 0.12) + 2; j++) {
                const f = a.step();
                world.step();
                let ref = c.frames[Math.round(f.phase * (c.frames.length - 1))],
                    p = a.read(),
                    r = 35;
                err += Math.hypot(...f.pose.slice(r, r + 3).map((v, k) => v - ref[r + k]));
                const distance = Math.hypot(...p.slice(r, r + 3).map((v, k) => v - ref[r + k]));
                actual += distance;
                peak = Math.max(peak, distance);
                n++;
                if (f.done) {
                    done = true;
                    break;
                }
            }
            console.log(JSON.stringify({ id: c.id, selected: m.id, n, done, actual: actual / n, pred: err / n, peak }));

            assert.ok(done);
            assert.equal(m.id, c.id);
            assert.ok(actual / n < 0.09);
        } finally {
            world.free();
        }
    }
}
await KickTraining.run(+process.argv[2], +process.argv[3], process.argv[4], process.argv.slice(5));
