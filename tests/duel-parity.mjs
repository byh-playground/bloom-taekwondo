// Optional audit against a prior checked-out Git revision on the same engine (no network).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
await READY;
const sha = process.argv[2],
    online = process.argv.includes('--online');
if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Expected exact previously checked-out commit');
const files = [];
try {
    for (const name of [
        'rig',
        'taekwondo',
        'dojang/combat',
        execFileSync('git', ['show', sha + ':src/dojang/simulation.js'], { encoding: 'utf8' }).includes(
            '../shared/physics/recovery',
        )
            ? 'shared/physics/recovery'
            : 'dojang/recovery',
        'dojang/advanced-motion',
        'dojang/simulation',
    ]) {
        const source = execFileSync('git', ['show', sha + ':src/' + name + '.js'], { encoding: 'utf8' });
        const segments = name.split('/');
        const path =
            'src/' +
            (segments.length > 1 ? segments.slice(0, -1).join('/') + '/' : '') +
            '.comparison-' +
            segments.at(-1) +
            '.js';
        files.push(path);
        await writeFile(
            path,
            source
                .replaceAll("'./combat.js'", "'./.comparison-combat.js'")
                .replaceAll("'./advanced-motion.js'", "'./.comparison-advanced-motion.js'")
                .replaceAll("'../shared/physics/recovery.js'", "'../shared/physics/.comparison-recovery.js'")
                .replaceAll("'./recovery.js'", "'./.comparison-recovery.js'")
                .replaceAll("'../rig.js'", "'../.comparison-rig.js'")
                .replaceAll("'../taekwondo.js'", "'../.comparison-taekwondo.js'")
                .replaceAll("'./rig.js'", "'./.comparison-rig.js'"),
        );
    }
    const previous = await import('../src/dojang/.comparison-simulation.js');
    const legacy = (options) => (previous.Dojang ? new previous.Dojang(options) : previous.createDojang(options));
    for (const mode of online ? ['online'] : ['practice', 'match']) {
        const a = legacy({ mode }),
            b = new Dojang({ mode });
        let prior = a.advance({ dt: 0, x: 0, z: 0 });
        b.advance({ dt: 0, x: 0, z: 0 });
        let observed = 0;
        try {
            for (let t = 0; t < 660; t++) {
                const goal = prior.opponent?.parts[1][0] ?? prior.bag;
                const cmd = {
                    dt: 1 / 20,
                    x: t % 89 < 6 ? 0.28 : 0,
                    z: t % 73 < 5 ? -0.25 : 0,
                    attack:
                        t % 21 === 0
                            ? { kind: t % 42 ? 'light' : 'heavy', target: { x: goal.x, y: goal.y, z: goal.z }, age: 0 }
                            : null,
                    jump: t % 95 === 45,
                    remote: { x: 0, z: 0, jump: t % 112 === 0 },
                    push: mode === 'practice' && t % 73 === 11 ? { x: 6, z: 5 } : null,
                };
                prior = a.advance(cmd);
                const f = b.advance(cmd);
                assert.deepEqual(f, prior, mode + ' t' + t);
                if (online) assert.deepEqual(b.checkpoint(), a.checkpoint(), mode + ' checkpoint t' + t);
                observed++;
                if (prior.match?.phase === 'result') break;
            }
        } finally {
            a.free();
            b.free();
        }
        console.log('exact pre-class differential', sha, mode, observed);
    }
} finally {
    await Promise.all(files.map((p) => unlink(p).catch(() => {})));
}
