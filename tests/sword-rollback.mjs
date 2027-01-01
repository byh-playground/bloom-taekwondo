import { SwordSession } from '../src/sword/session/rollback.js';
import { READY } from '../src/sword/simulation/world.js';
import assert from 'node:assert/strict';
import { Stroke } from '../src/sword/simulation/stroke.js';
await READY;
function connect(queue, listeners, clock, delay) {
    const pairs = [0, 1].map(
        (i) =>
            new SwordSession({
                seat: i ? 'b' : 'a',
                id: 'sword-test',
                clock,
                onEvent: (e) => {
                    assert.notEqual(e.type, 'desync');
                },
                transport: {
                    subscribe(fn) {
                        listeners[i] = fn;
                        return () => {};
                    },
                    send(bytes) {
                        queue.push({ at: clock() + delay(), target: 1 - i, bytes: bytes.slice() });
                        return true;
                    },
                },
            }),
    );
    return pairs;
}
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
        const pairs = connect(
            queue,
            listeners,
            () => now,
            () => latency / 2,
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

// A reordered packet rewinds only one peer into the pause after a cut.
// Require agreement at every retained boundary, including the pause itself.
{
    let now = 0,
        t = 0,
        last = 0,
        seed = 236;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const queue = [],
        listeners = [];
    const pairs = connect(
        queue,
        listeners,
        () => now,
        () => 100 * random() + 10,
    );
    for (let n = 0; n < 520; n++, now += 5) {
        for (const p of queue.filter((q) => q.at <= now)) {
            queue.splice(queue.indexOf(p), 1);
            listeners[p.target](p.bytes);
        }
        for (const p of pairs) {
            p.session.poll();
            assert.equal(p.session.failure, null);
        }
        while (last < Math.min(...pairs.map((p) => p.session.confirmedBoundary))) {
            last++;
            const [a, b] = pairs.map((p) => p.session.getStateHash(last));
            assert.equal(typeof a, 'number');
            assert.equal(a, b, 'confirmed tick ' + last);
        }
        if (n % 10 || !pairs.every((p) => p.session.ready)) continue;
        for (const p of pairs) {
            if (t === 0 || random() < 0.15) p.input('move', { x: random() - 0.5, z: t < 15 ? -1 : random() - 0.7 });
            if (random() < 0.5)
                p.input('blade', {
                    kind: 'hover',
                    point: { x: 3 * random() - 1.5, y: 3 * random() - 1.5, rayX: 0.61, rayY: 0.5 },
                });
            if (random() < 0.12) p.input('blade', { kind: random() < 0.6 ? 'heavy' : 'light' });
            p.advance();
        }
        t++;
    }
    assert.ok(last >= 40);
    for (const p of pairs) {
        assert.ok(p.adapter.frame.cut);
        p.close();
    }
    console.log('Reordered cut and one-sided rollback verified through tick', last);
}

// The nominal centimetre grid point (.30,.72) is outside after float32 packing.
{
    const pair = connect(
        [],
        [],
        () => 0,
        () => 0,
    );
    const p = pair[0];
    const aim = (x, y) => p.input('blade', { kind: 'hover', point: { x, y, rayX: 0.61, rayY: 0.5 } });
    const read = () => {
        const v = new DataView(p.controls.held.buffer);
        return { x: v.getFloat32(3, true), y: v.getFloat32(7, true) };
    };
    for (const [x, y] of [
        [0.3, 0.719],
        [0.78, 0],
        [0.780000001, 0],
        [0.779999999, 0],
        [0.30001, 0.29999],
        [0.29999, 0.30001],
    ]) {
        aim(x, y);
        assert.equal(Stroke.outside(read()), Stroke.outside({ x, y }));
        assert.equal(Stroke.mark(read()), Stroke.mark({ x, y }));
    }
    aim(0.3, 0.719);
    p.input('blade', { kind: 'heavy' });
    assert.equal(p.controls.edge, null);
    aim(1.1, 0.2);
    const initial = read();
    for (let i = 0; i < 160; i++) {
        aim(1.1 + 0.0001 * Math.sin(i), 0.2);
        assert.deepEqual(read(), initial);
    }
    aim(1.104, 0.2);
    p.input('blade', { kind: 'light' });
    assert.equal(new DataView(p.controls.edge.buffer).getFloat32(1, true), Math.fround(1.104));
    pair.forEach((s) => s.close());
}

// A three-tick head start formerly diverged on the first torso fracture
// at boundary 151. Keep checking through the end of the round.
{
    let now = 0,
        queue = [],
        listeners = [],
        last = 0;
    const pair = connect(
        queue,
        listeners,
        () => now,
        () => 8,
    );
    for (let i = 0; i < 201; i++) {
        while (queue.length && queue[0].at <= now) {
            const p = queue.shift();
            listeners[p.target](p.bytes);
        }
        for (const p of pair) p.session.poll();
        while (last < Math.min(...pair.map((p) => p.session.confirmedBoundary))) {
            last++;
            const [a, b] = pair.map((p) => p.session.getStateHash(last));
            assert.equal(typeof a, 'number');
            assert.equal(a, b, 'offset peer boundary ' + last);
        }
        for (const [ix, p] of pair.entries()) {
            if (!p.session.ready || (ix && i < 3)) continue;
            const t = p.session.tick;
            const aim = (x, y) => p.input('blade', { kind: 'hover', point: { x, y, rayX: 0.61, rayY: 0.5 } });
            if (ix === 0) {
                p.input('move', { x: 0, z: t >= 60 && t < 85 ? -1 : 0 });
                aim(t < 136 ? 1.12 : 1.23, 0.01);
                if ([107, 141, 165].includes(t)) p.input('blade', { kind: 'heavy' });
            } else {
                aim(t >= 90 && t < 130 ? -0.69 : 1.45, t >= 90 && t < 130 ? 0 : 0.2);
                if (t === 8) p.input('blade', { kind: 'heavy' });
            }
            p.advance();
        }
        now += 50;
    }

    assert.ok(last >= 190);
    assert.ok(pair[0].session.metrics.rollbacks > 0);
    assert.equal(pair[1].session.metrics.rollbacks, 0);
    for (const p of pair) {
        assert.equal(p.adapter.end, 190);
        p.close();
    }
}
