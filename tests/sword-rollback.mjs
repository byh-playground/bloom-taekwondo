import { SwordSession } from '../src/sword/session/rollback.js';
import { READY } from '../src/sword/simulation/world.js';
import assert from 'node:assert/strict';
await READY;
for (const attacker of [0, 1]) {
    let reference;
    const defender = 1 - attacker,
        sign = attacker ? -1 : 1;
    for (const latency of [0, 50, 100, 200]) {
        let now = 0,
            queue = [],
            listeners = [],
            t = 0,
            log = [],
            last = 0;
        const pairs = [0, 1].map(
            (i) =>
                new SwordSession({
                    seat: i ? 'b' : 'a',
                    id: 'sword-test',
                    clock: () => now,
                    onEvent: (e) => {
                        if (e.type.includes('desync')) console.log('bad', e);
                    },
                    transport: {
                        subscribe(fn) {
                            listeners[i] = fn;
                            return () => {};
                        },
                        send(bytes) {
                            queue.push({ at: now + latency / 2, target: 1 - i, bytes: bytes.slice() });
                            return true;
                        },
                    },
                }),
        );
        const hover = (i, x, y = 0) =>
            pairs[i].input('blade', { kind: 'hover', point: { x, y, rayX: 0.61, rayY: 0.5 } });
        for (let n = 0; n < 1800; n++, now += 5) {
            while (queue.length && queue[0].at <= now) {
                const p = queue.shift();
                listeners[p.target](p.bytes);
            }
            for (const p of pairs) {
                p.session.poll();
                assert.equal(p.session.failure, null);
            }
            const boundary = Math.min(...pairs.map((p) => p.session.confirmedBoundary));
            while (last < boundary) {
                last++;
                const frames = pairs.map((p) => p.adapter.rows.get(last).frame);
                const [a, b] = frames;
                assert.deepEqual(a.score, b.score.slice().reverse());
                assert.equal(a.cut?.part, b.cut?.part);
                if (a.cut) assert.equal(a.cut.victim, 1 - b.cut.victim);
                if (a.result && log.length < a.result.id) log.push([last, a.result.label, b.result?.label]);
            }
            if (n % 10 || !pairs.every((p) => p.session.ready)) continue;
            if (t >= 128) {
                if (pairs.every((p) => p.session.confirmedBoundary === t)) break;
                continue;
            }
            if (t === 0) {
                pairs[0].input('move', { x: 0, z: -1 });
                hover(defender, 0, 1.25);
            }
            if (t === 25) pairs[0].input('move', { x: 0, z: 0 });
            if (t === 16) hover(attacker, sign * 1.12);
            if (t === 42) hover(defender, -sign * 0.7);
            if (t === 34 || t === 58 || t === 88) pairs[attacker].input('blade', { kind: 'heavy' });
            if (t === 52) hover(defender, 0, 1.3);
            if (t === 54) hover(attacker, -sign);
            if (t === 80) hover(attacker, sign * 1.2);
            for (const p of pairs) assert.equal(p.advance().status, 'advanced');
            t++;
            if (t === 35) assert.ok(pairs[attacker].adapter.frame.phase);
        }
        console.log(
            latency,
            attacker,
            t,
            log,
            pairs.map((p) => [
                p.session.metrics.rollbacks,
                p.session.confirmedBoundary,
                p.session.getStateHash(),
                p.adapter.end,
            ]),
        );
        assert.equal(last, 128);
        assert.equal(pairs[0].session.getStateHash(), pairs[1].session.getStateHash());
        reference ??= pairs[0].session.getStateHash();
        assert.equal(reference, pairs[1].session.getStateHash());
        assert.deepEqual(log[0], [44, '쳐내기', '쳐내기']);
        assert.equal(log.length, 3);
        assert.equal(log[1][0], 68);
        assert.match(log[1][1], /절단/);
        assert.equal(log[2][0], 98);
        assert.ok(pairs[attacker].adapter.frame.cut.head);
        assert.equal(pairs[defender].adapter.frame.cut.victim, 0);
        for (const p of pairs) p.close();
    }
}
