import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
export async function probe(limit, deep) {
    await READY;
    const game = new Dojang({ mode: 'online' }),
        altered = new Dojang({ mode: 'online' }),
        recover = new Dojang({ mode: 'online' });
    const fnv = (buf) => {
        let h = 2166136261;
        for (const b of buf) h = Math.imul(h ^ b, 16777619);
        return (h >>> 0).toString(16);
    };
    const heads = [],
        summary = [],
        checkpoints = [],
        times = [],
        restoreTimes = [],
        suffixes = [];
    let f = game.advance({ dt: 0, x: 0, z: 0 }),
        lastAttack = -20,
        diverged = false,
        reconciled = 0,
        byHit = false,
        byRecovery = false,
        byKo = false,
        bytesPeak = 0;
    altered.advance({ dt: 0, x: 0, z: 0 });
    recover.advance({ dt: 0, x: 0, z: 0 });
    try {
        for (let i = 0; i < limit; i++) {
            const [x, , z] = f.root,
                [ox, , oz] = f.opponent.root,
                d = Math.hypot(ox - x, oz - z),
                dir = d ? [(ox - x) / d, (oz - z) / d] : [0, 0];
            const ready = !f.recovery && !f.phase && !f.opponent.recovery,
                move = ready ? (d > 1.1 ? 0.65 : d < 0.9 ? -0.5 : 0) : 0;
            const attack = ready && d <= 1.15 && d >= 0.8 && i - lastAttack >= 20;
            if (attack) lastAttack = i;
            const point = f.opponent.parts[1][0];
            const cmd = {
                dt: 1 / 20,
                x: move * dir[0],
                z: move * dir[1],
                remote: { x: 0, z: 0 },
                attack: attack
                    ? { kind: 'heavy', target: { x: point.x, y: point.y + 0.04, z: point.z }, age: 0 }
                    : null,
            };
            const before = deep ? game.checkpoint() : null;
            f = game.advance(cmd);
            if (deep && i % 31 === 1) {
                const bad = { ...cmd, x: cmd.x + 0.7, remote: { x: 0.4, z: 0.4, jump: true } };
                for (let j = 0; j < 3; j++) altered.advance(bad);
                const off = altered.checkpoint(),
                    start = performance.now();
                altered.restore(before);
                restoreTimes.push(performance.now() - start);
                altered.advance(cmd);
                diverged ||= fnv(off) !== fnv(game.checkpoint());
                reconciled++;
            } else if (deep) altered.advance(cmd);
            const start = performance.now(),
                state = game.checkpoint();
            times.push(performance.now() - start);
            bytesPeak = Math.max(bytesPeak, state.length);
            const h = fnv(state);
            const n = new DataView(state.buffer, state.byteOffset, state.byteLength).getUint32(0, true);
            const js = state.subarray(4, 4 + n),
                physics = state.subarray(n + 4);
            if (deep) {
                const alt = altered.checkpoint();
                if (!state.every((b, k) => alt[k] === b) || state.length !== alt.length)
                    throw Error('different rollback t=' + i + ' main=' + h + ' alt=' + fnv(alt));
                if (
                    i % 23 === 4 ||
                    (Boolean(f.opponent.recovery) && !byRecovery) ||
                    (f.match.phase === 'ending' && !byKo)
                ) {
                    recover.restore(before);
                    const other = recover.advance(cmd),
                        after = recover.checkpoint();
                    if (
                        JSON.stringify(f) !== JSON.stringify(other) ||
                        state.length !== after.length ||
                        !state.every((b, k) => after[k] === b)
                    )
                        throw Error('failed independent full restore t=' + i);
                    checkpoints.push(i);
                }
            }
            byHit ||= f.match.opponentHealth < f.match.maxHealth;
            byRecovery ||= Boolean(f.opponent.recovery);
            byKo ||= f.match.reason === 'ko';
            summary.push([h, fnv(js), fnv(physics)]);
            if (i < 12) heads.push(JSON.parse(new TextDecoder().decode(js)));
            if (f.match.phase === 'result') break;
        }
        return {
            summary,
            heads,
            frames: summary.length,
            checkpoints,
            reconciled,
            diverged,
            byHit,
            byRecovery,
            byKo,
            bytesPeak,
            p95Save: times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)],
            p95Restore: restoreTimes.sort((a, b) => a - b)[Math.floor(restoreTimes.length * 0.95)],
        };
    } finally {
        game.free();
        altered.free();
        recover.free();
    }
}
