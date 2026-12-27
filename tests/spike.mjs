import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
const a = createDojang({ mode: 'online' }),
    b = createDojang({ mode: 'online' });
const bytes = (q) => Buffer.from(q.physicsCheckpoint());
let fa,
    bytesize,
    checked = 0;
try {
    for (let i = 0; i < 300; i++) {
        const input = {
            dt: 1 / 60,
            x: 0,
            z: 0,
            attack: i === 45 ? { kind: 'light', target: fa.bag } : null,
            remote: { x: 0, z: 0, attack: i === 145 ? { kind: 'heavy', target: fa.parts[1][0] } : null },
        };
        fa = a.advance(input);
        const fb = b.advance(input);
        if (JSON.stringify(fa) !== JSON.stringify(fb)) {
            console.log('DIFFER', i, 'at phase', fa.phase, fb.phase, 'root', fa.root, fb.root);
            process.exitCode = 1;
            break;
        }
        checked++;
        if (i === 50 || i === 80 || i === 250) {
            const data = bytes(a);
            bytesize = data.length;
            assert.ok(data.equals(bytes(b)));
            b.restorePhysics(data);
            console.log('tick', i, 'bytes', data.length, 'same immediately', data.equals(bytes(b)));
        }
    }
    console.log('exact physical+display frames', checked, 'snapshot bytes', bytesize);
} finally {
    a.free();
    b.free();
}
