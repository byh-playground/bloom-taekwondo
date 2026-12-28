import { reference, LIBRARY } from './reference.mjs';
import { RigPose, READY } from '../src/rig.js';
import { CLIPS } from '../src/clips.js';
import { trainMotionController, tuneMotionDrive } from '../sdk/motion-training.js';
import { createMotionActor } from '../sdk/motion-matching.js';
import rapier from '@dimforge/rapier3d-compat';
import * as three from 'three';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
await READY;
const flat = (b) => [...b.center.toArray(), ...b.rotation.toArray()];
const clips = CLIPS.map((c, i) => {
    const [x, y, z] = LIBRARY[i];
    return {
        id: c.id,
        durationMs: c.durationMs,
        goal: [x, y, z],
        frames: Array.from({ length: 101 }, (_, j) =>
            RigPose.fromChannels(reference({ ...c, x, y, z }, j / 100), 1).flatMap(flat),
        ),
    };
});
const rig = RigPose.fromChannels(reference({ ...CLIPS[0], x: 0, y: 0, z: 0 }, 0), 1).map((p, i) => ({
    name: 'body' + i,
    rest: flat(p),
    parent: p.parent,
    anchor: p.anchor.toArray(),
    length: p.length,
    radius: p.radius,
    mass: i < 2 ? 8 : 2,
}));
let model = trainMotionController(
    { rig, goals: ['x', 'y', 'z'], clips },
    { width: +process.argv[2] || 128, latentSize: +process.argv[3] || 12 },
);
const result = tuneMotionDrive(model, { rapier, three, createActor: createMotionActor, clips });
model = result.model;
console.log('scores', result.scores, 'drive', model.drive);
for (const c of clips) {
    const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 120;
    const a = createMotionActor({ model, rapier, world, three });
    const m = a.start(c.goal);
    let err = 0,
        actual = 0,
        n = 0;
    for (let j = 0; j < 160; j++) {
        const f = a.step();
        world.step();
        let ref = c.frames[Math.round(f.phase * 100)],
            p = a.read(),
            r = 35;
        err += Math.hypot(...f.pose.slice(r, r + 3).map((v, k) => v - ref[r + k]));
        actual += Math.hypot(...p.slice(r, r + 3).map((v, k) => v - ref[r + k]));
        n++;
        if (f.done) break;
    }
    console.log(
        model.latentSize,
        c.id,
        m.id,
        Math.round(m.durationMs),
        +(err / n).toFixed(3),
        +(actual / n).toFixed(3),
    );
    assert.equal(m.id, c.id);
    assert.ok(actual / n < 0.09);
    world.free();
}

await writeFile(process.argv[4], JSON.stringify({ model, goals: LIBRARY }));
