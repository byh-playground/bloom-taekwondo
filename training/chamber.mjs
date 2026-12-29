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
    static trial(sequence, height) {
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
                    (sent !== 2 || delay++ >= Math.round(0.18 * HZ))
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
                frame = game.advance({ dt: 1 / HZ, x: 0, z: 0, attack });
                if (frame.last?.id !== sequence.length) continue;
                if (!start && frame.phase >= 0.42) start = ChamberTraining.pose(frame);
                if (frame.last.hit || frame.phase >= 0.67) {
                    contact = ChamberTraining.pose(frame);
                    break;
                }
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
console.log(JSON.stringify(brain.chamber));
