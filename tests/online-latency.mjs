import assert from 'node:assert/strict';
import { RemoteSeat } from '../src/dojang/online.js';
import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
// Explicit virtual one-way legs: two monotonic epochs differ by 7h; physics is real.
// Numbers are synthetic scheduling/physics evidence, not achieved WAN response.
for (const [down, up] of [
    [20, 20],
    [50, 50],
    [80, 80],
    [100, 100],
    [30, 100],
    [100, 30],
]) {
    const rtt = down + up,
        seat = new RemoteSeat(),
        sim = createDojang({ mode: 'online' });
    const dt = 1 / 60;
    try {
        let f = sim.advance({ dt, x: 0, z: 0 }),
            seq = 0,
            anchor = 0;
        const wire = (at, attack, extra = 0) => {
            const g0 = at + down + 7 * 3600000,
                g1 = g0 + 5;
            seat.record(++anchor, at);
            const received = at + down + 5 + up + extra;
            seat.accept({ anchor, seq: ++seq, offset: g1 - g0, x: 0, z: 0, attack }, received);
            return { received, command: seat.read(received) };
        };
        for (let i = 0; i < 4; i++) wire(1000 + 200 * i, null);
        const target = f.parts[1][0];
        const fresh = wire(2000, { kind: 'light', target, age: 0 });
        assert.ok(fresh.command.attack, 'fresh guest input');
        for (let i = 0; i < 90; i++)
            f = sim.advance({ dt, x: 0, z: 0, remote: i === 0 ? fresh.command : { x: 0, z: 0 } });
        assert.equal(f.opponent.last.id, 1);
        assert.ok(f.match.playerHealth < 100, 'guest strike physically hit');
        const stale = wire(4000, { kind: 'heavy', target, age: 0 }, 225).command;
        assert.equal(stale.attack, null);
        const oldSource = wire(4100, { kind: 'heavy', target, age: 0.16 }).command;
        assert.equal(oldSource.attack, null);
        for (let i = 0; i < 90; i++)
            f = sim.advance({
                dt,
                x: 0,
                z: 0,
                attack: i === 0 ? { kind: 'light', target: f.opponent.parts[1][0] } : null,
            });
        assert.equal(f.last.id, 1);
        assert.equal(f.opponent.last.id, 1);
        assert.ok(f.match.opponentHealth < 100, 'host hit');
        console.log(
            'synthetic RTT',
            rtt,
            'down/up',
            down,
            up,
            'effective guest attack age ms',
            Math.round(fresh.command.attack.age * 1000),
            'HP',
            f.match.playerHealth,
            f.match.opponentHealth,
        );
    } finally {
        sim.free();
    }
}
