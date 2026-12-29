// Offline only. Match the live two-link solver, then replay the fitted motion
// on one free actor without guessing a hit, opponent, or input correction.
import fs from 'node:fs';
import { solveTwoBone } from '../../sdk/kinematics.js';
import { createMotionActor, createMotionController } from '../../sdk/motion-matching.js';
import { trainMotionController, tuneMotionDrive } from '../../sdk/motion-training.js';
import { HZ, READY } from '../../src/rig.js';
import rapier from '@dimforge/rapier3d-compat';
import * as three from 'three';

const DIMENSIONS = 7;
const GROUND_CLEARANCE = 0.15;
const vector = ([x, y, z]) => ({ x, y, z });
const coords = (p) => [p.x, p.y, p.z];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

class KickTrial {
    static solve(sequence) {
        if (
            !Array.isArray(sequence) ||
            sequence.length < 3 ||
            sequence.some(
                (frame) =>
                    !Array.isArray(frame) ||
                    frame.length !== 22 ||
                    frame.some((joint) => !Array.isArray(joint) || joint.length !== 3 || !joint.every(Number.isFinite)),
            )
        )
            throw Error('Expected N × 22 × 3 joint positions');
        const length = (i, j) =>
            sequence.map((f) => Math.hypot(...sub(f[i], f[j]))).sort((a, b) => a - b)[Math.floor(sequence.length / 2)];
        for (const [a, b, c] of [
            [1, 4, 7],
            [2, 5, 8],
            [16, 18, 20],
            [17, 19, 21],
        ]) {
            const upper = length(a, b),
                lower = length(b, c);
            for (const f of sequence) {
                const result = solveTwoBone(vector(f[a]), vector(f[c]), vector(sub(f[b], f[a])), upper, lower);
                const end = coords(result.end);
                if (a < 3) f[c + 3] = end.map((x, i) => x + f[c + 3][i] - f[c][i]);
                f[b] = coords(result.joint);
                f[c] = end;
            }
        }
        return sequence;
    }

    constructor(clip) {
        this.clip = clip;
        // Use the shipped rig definition only. No fitted weights are reused.
        const { rig } = JSON.parse(
            fs.readFileSync(new URL('../../src/controller.json', import.meta.url), 'utf8'),
        ).model;
        this.basis = { rig, goals: ['x', 'y', 'z'], clips: [clip] };
    }

    metrics(poses) {
        const { frames, durationMs } = this.clip;
        const error = (i) =>
            100 *
            mean(
                poses.map((p, j) =>
                    Math.hypot(
                        ...sub(
                            p.slice(i * DIMENSIONS, i * DIMENSIONS + 3),
                            frames[j].slice(i * DIMENSIONS, i * DIMENSIONS + 3),
                        ),
                    ),
                ),
            );
        const y = (i) => poses.map((p) => p[i * DIMENSIONS + 1]);
        const peak = (i) => (y(i).indexOf(Math.max(...y(i))) * durationMs) / (poses.length - 1);
        return {
            body_cm: mean(this.basis.rig.map((_, i) => error(i))),
            right_cm: error(5),
            left_cm: error(8),
            hip_rise_cm: 100 * (Math.max(...y(0)) - y(0)[0]),
            left_peak_ms: peak(8),
            right_peak_ms: peak(5),
            both_feet_above_15cm_ms:
                durationMs * mean(poses.map((f) => Number(Math.min(f[36], f[57]) > GROUND_CLEARANCE))),
        };
    }

    predict(params) {
        const model = trainMotionController(this.basis, params);
        const ctrl = createMotionController(model);
        const action = ctrl.start(this.clip.goal);
        const dt = action.durationMs / (this.clip.frames.length - 1);
        // Controller.step requires strictly positive dt, including for the first pose.
        const network = this.clip.frames.map((_, i) => ctrl.step(i ? dt : 1e-5).pose);
        return { params, model, network, metrics: this.metrics(network) };
    }

    replay(model) {
        const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
        try {
            world.timestep = 1 / HZ;
            const actor = createMotionActor({ model, world, rapier, three });
            actor.start(this.clip.goal);
            const samples = [actor.read()];
            const count = Math.round((this.clip.durationMs * HZ) / 1000);
            for (let i = 0; i < count; i++) {
                actor.step();
                world.step();
                samples.push(actor.read());
            }
            return this.clip.frames.map((_, i) => samples[Math.round((count * i) / (this.clip.frames.length - 1))]);
        } finally {
            world.free();
        }
    }

    train() {
        const candidates = [12, 20, 28].map((latentSize) =>
            this.predict({ phaseLocked: true, width: 128, latentSize, seed: 42 }),
        );
        const best = candidates.reduce((a, b) => (a.metrics.body_cm <= b.metrics.body_cm ? a : b));
        const { model } = tuneMotionDrive(best.model, {
            rapier,
            three,
            createActor: createMotionActor,
            clips: [this.clip],
            hz: HZ,
        });
        const physics = this.replay(model);
        const source = this.clip.frames;
        const results = {
            source: this.clip.id,
            trainingClips: 1,
            heldOutClips: 0,
            sourceMetrics: this.metrics(source),
            runs: candidates.map(({ params, metrics }) => ({ params, metrics })),
            selected: best.params,
            physics: this.metrics(physics),
            drive: model.drive,
        };
        return {
            results,
            frames: { source, network: best.network, physics },
            study: { model, goals: [this.clip.goal] },
        };
    }
}

await READY;
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const operation = process.argv[2];
if (operation !== 'solve' && operation !== 'train') throw Error('Expected solve or train');
const output = operation === 'solve' ? KickTrial.solve(input) : new KickTrial(input).train();
process.stdout.write(
    JSON.stringify(output, (_, v) => {
        if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Non-finite motion result');
        return v;
    }),
);
