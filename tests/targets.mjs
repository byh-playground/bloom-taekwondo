import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
const rows = [];
for (const n of process.argv[2] === 'train' ? [0, 2, 5, 7, 9, 12, 14] : [1, 3, 6, 10, 13]) {
    for (let i = 0; i < 11; i++) {
        const y = 0.78 + i * 0.1 + (process.argv[2] === 'train' ? 0 : 0.035);
        const g = createDojang();
        let f = g.advance({ dt: 1 / 60, x: 0, z: 0 });
        for (let k = 0; k < n; k++) f = g.advance({ dt: 1 / 60, x: 1, z: 0 });
        const dist = 0.328 - f.root[0];
        for (let k = 0; k < 50; k++) {
            f = g.advance({ dt: 1 / 60, x: 0, z: 0, target: k === 0 ? { x: 0.328, y, z: 0 } : null });
            if (f.last?.hit) break;
        }
        rows.push([dist, y, f.last?.hit ? y - f.last.impact.y : null, n]);
        g.free();
    }
}
if (process.argv[2] === 'train') console.log(JSON.stringify(rows));
else {
    const errors = rows.filter((r) => r[2] !== null).map((r) => Math.abs(r[2]));
    const mean = errors.reduce((s, v) => s + v, 0) / errors.length;
    console.log({ hits: errors.length, mean, max: Math.max(...errors) });
    if (errors.length !== 55 || mean > 0.09351 || Math.max(...errors) > 0.389) throw Error('목표 위치 회귀');
}
