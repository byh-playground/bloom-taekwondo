import { Vector3 } from 'three';
import brain from '../src/controller.json' with { type: 'json' };
import { READY, HZ } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';

await READY;
const sequences = {
    side: 'H',
    short: 'LL',
    round: 'LH',
    double: 'LLL',
    pair: 'LLH',
    tornado: 'LHH',
    hook: 'HHL',
    back: 'HLH',
    sidehook: 'HLL',
};
const views = [0, Math.PI / 4, Math.PI / 2];

class ChamberTraining {
    static trial(sequence, height, path, approachTicks = 0) {
        const game = new Dojang();
        try {
            let frame,
                sent = 0,
                delay = 0,
                start,
                contact;
            for (let tick = 0; tick < 4 * HZ; tick++) {
                let attack = null;
                if (
                    sent < sequence.length &&
                    (!frame || (frame.last?.id === sent && (!frame.phase || frame.phase >= 0.85))) &&
                    (sent !== 2 || delay++ >= approachTicks + Math.round(0.18 * HZ))
                ) {
                    attack = {
                        kind: sequence[sent++] === 'H' ? 'heavy' : 'light',
                        target: {
                            x: frame ? frame.bag.x - 0.252 : 0.328,
                            y: sent === sequence.length ? height : 1.29,
                            z: frame ? frame.bag.z : 0,
                        },
                    };
                }
                const x = delay > 0 && delay <= approachTicks ? 1 : 0;
                frame = game.advance({ dt: 1 / HZ, x, z: 0, attack });
                if (frame.last?.id !== sequence.length) continue;
                if (path && frame.phase) path.push({ phase: frame.phase, ...ChamberTraining.pose(frame) });
                if (!start && frame.phase >= 0.42) start = ChamberTraining.pose(frame);
                if (!contact && (frame.last.hit || frame.phase >= 0.67)) {
                    contact = ChamberTraining.pose(frame);
                    if (frame.last.hit && frame.last.technique === 'hook') {
                        const [centre, rotation] = frame.parts[frame.last.side === 1 ? 5 : 8];
                        const axis = new Vector3(0, 1, 0).applyQuaternion(rotation);
                        contact.surface = new Vector3().copy(frame.last.impact).sub(centre).dot(axis);
                    }
                    if (!path) break;
                }
                if (!frame.phase) break;
            }
            return { start, contact, hit: frame.last.hit };
        } finally {
            game.free();
        }
    }

    static pose(f) {
        const side = f.last.side,
            i = side === 1 ? 5 : 8;
        const foot = f.parts[i][0],
            shin = f.parts[i - 1][0];
        return { x: foot.x - f.root[0], y: foot.y, z: side * (foot.z - f.root[2]), rise: foot.y - shin.y };
    }

    static loss(sequence, height, direction) {
        const { start, contact, hit } = ChamberTraining.trial(sequence, height);
        if (!start || !hit) return 100;
        // Orthographic projections of simulated travel and the target stroke.
        const dx = contact.x - start.x,
            dz = contact.z - start.z;
        let loss = 0;
        for (const angle of views) {
            const horizontal = (dx - 0.46) * Math.sin(angle) - (dz + direction * 0.39) * Math.cos(angle);
            loss += horizontal ** 2 + (contact.y - start.y - 0.12) ** 2;
        }
        return loss + 15 * (contact.rise - 0.065) ** 2 + 4 * (contact.y - height) ** 2;
    }

    // Score both halves separately: a straight attack with a wide recovery
    // must not receive the same score as two curved strokes.
    static arcLoss(sequence, height) {
        const path = [];
        const { hit } = ChamberTraining.trial(sequence, height, path);
        if (!hit) return 100;
        const errors = [0, 0],
            counts = [0, 0];
        for (const { phase, x, y } of path) {
            if (phase < 0.18 || phase > 0.96) continue;
            const leg = phase < 0.62 ? 0 : 1;
            const angle = Math.PI * (leg ? 0.22 + (0.78 * (phase - 0.62)) / 0.38 : -1 + (1.22 * (phase - 0.18)) / 0.44);
            const dx = x - (0.27 + 0.55 * Math.sin(angle));
            const dy = y - (0.08 + (height - 0.08) * 0.54 * (1 + Math.cos(angle)));
            errors[leg] += dx * dx + dy * dy;
            counts[leg]++;
        }
        return errors[0] / counts[0] + errors[1] / counts[1];
    }

    static fitArc(id, sequence) {
        const fit = brain.chamber[id];
        if (!fit.sweep) return;
        let best = Infinity,
            winner;
        for (const attackArc of [0.85, 1])
            for (const returnArc of [0.8, 1]) {
                brain.chamber[id] = { ...fit, attackArc, returnArc };
                // A roundhouse can lead into a jumping kick. Check that the
                // landing still leaves it in reach after a short forward step.
                if (
                    id === 'round' &&
                    ![1.05, 1.65].every((y) => ChamberTraining.trial('LHL', y, null, Math.round(0.05 * HZ)).hit)
                )
                    continue;
                const score = [1.18, 1.29, 1.4].reduce((sum, y) => sum + ChamberTraining.arcLoss(sequence, y), 0);
                if (score < best) {
                    best = score;
                    winner = brain.chamber[id];
                }
            }
        if (!winner) throw new Error('No viable arc for ' + id);
        brain.chamber[id] = winner;
    }

    // Recheck knee direction with the final arc active. A toe-first collision
    // cannot count as a successful hook when choosing a training candidate.
    static fitHeel() {
        const fit = brain.chamber.hook;
        let winner,
            best = Infinity;
        for (const pole of [0.45, 0.85, 1.2]) {
            brain.chamber.hook = { ...fit, pole };
            const heights = [1.05, 1.29, 1.65];
            const samples = heights.map((y) => ChamberTraining.trial(sequences.hook, y));
            if (!samples.every((r) => r.hit && r.contact.surface < 0)) continue;
            const loss = samples.reduce(
                (sum, r, i) => sum + Math.abs(r.contact.y - heights[i]) + Math.abs(r.contact.surface + 0.09),
                0,
            );
            if (loss < best) {
                best = loss;
                winner = brain.chamber.hook;
            }
        }
        if (!winner) throw Error('No heel-first hook at all target heights');
        brain.chamber.hook = winner;
    }

    static fit(id, sequence) {
        const direction = ['round', 'pair', 'tornado'].includes(id) ? 1 : ['hook', 'sidehook'].includes(id) ? -1 : 0;
        let best = Infinity,
            winner;
        // The opening side kick already chambers at target height. Moving its
        // ankle shifts the bag out of reach for a high follow-up.
        const poles = id === 'side' ? [0.51, 0.85, 1.2] : [0.45, 0.85, 1.2];
        const strengths = id === 'side' ? [0] : id === 'round' ? [0.4, 0.58] : [0.58, 0.9];
        for (const pole of poles) {
            for (const strength of strengths) {
                const candidate = {
                    pole,
                    lift: strength,
                    tuck: direction === 0 ? -0.28 * strength : 0,
                    sweep: direction * 0.46 * strength,
                };
                brain.chamber[id] = candidate;
                const heights = id === 'side' ? [1.18, 1.29, 1.4] : [1.18, 1.4];
                const score = heights.reduce((sum, y) => sum + ChamberTraining.loss(sequence, y, direction), 0);
                if (score < best) {
                    best = score;
                    winner = candidate;
                }
            }
        }
        brain.chamber[id] = winner;
    }
}
brain.chamber = {};
for (const [id, sequence] of Object.entries(sequences)) ChamberTraining.fit(id, sequence);
for (const [id, sequence] of Object.entries(sequences)) ChamberTraining.fitArc(id, sequence);
ChamberTraining.fitHeel();
console.log(JSON.stringify(brain.chamber));
