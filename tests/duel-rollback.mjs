import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { PhysicalDuelSession } from '../src/dojang/duel-rollback.js';
await READY;
for (const [latency, attacker] of [
    [40, 0],
    [100, 1],
    [160, 0],
    [200, 1],
]) {
    let now = 0;
    const listeners = [],
        queue = [],
        events = [],
        deliver = () => {
            while (queue.length && queue[0].at <= now) {
                const m = queue.shift();
                listeners[m.target](m.bytes);
            }
        };
    const pairs = [0, 1].map(
        (i) =>
            new PhysicalDuelSession({
                seat: i ? 'b' : 'a',
                id: 'test-real',
                clock: () => now,
                onEvent: (e) => events.push(e.type),
                transport: {
                    subscribe(f) {
                        listeners[i] = f;
                        return () => {};
                    },
                    send(bytes) {
                        queue.push({ at: now + latency / 2, target: 1 - i, bytes: bytes.slice() });
                        return true;
                    },
                },
            }),
    );
    let lastAttack = -50,
        t = 0,
        submitted = 0;
    try {
        for (let step = 0; step < 26000; step++, now += 5) {
            deliver();
            for (const p of pairs) p.poll();
            if (!pairs.every((p) => p.session.ready)) continue;
            if (step % 10 === 0) {
                if (t < 650 && !pairs.every((p) => p.resultConfirmed)) {
                    for (let i = 0; i < 2; i++) {
                        const p = pairs[i],
                            frame = p.adapter.frame,
                            me = i ? frame.opponent : frame,
                            op = i ? frame : frame.opponent;
                        const [x, , z] = me.root,
                            [ox, , oz] = op.root,
                            d = Math.hypot(ox - x, oz - z);
                        const ready = !me.phase && !me.recovery && !op.recovery && frame.match.phase === 'fighting';
                        const move = i === attacker && ready ? (d > 1.1 ? 0.65 : d < 0.9 ? -0.5 : 0) : 0,
                            point = op.parts[1][0];
                        const kick = i === attacker && ready && d >= 0.8 && d <= 1.15 && t - lastAttack >= 19;
                        if (kick) {
                            lastAttack = t;
                            submitted++;
                        }
                        p.input(
                            {
                                x: (move * (ox - x)) / (d || 1),
                                z: (move * (oz - z)) / (d || 1),
                                attack: kick
                                    ? { kind: 'heavy', target: { x: point.x, y: point.y + 0.04, z: point.z }, age: 0 }
                                    : null,
                            },
                            now,
                        );
                        assert.equal(p.advance(now)?.status, 'advanced');
                    }
                    t++;
                } else if (pairs.every((p) => p.session.confirmedBoundary === t)) break;
            }
            for (const p of pairs) assert.equal(p.session.failure, null);
        }
        const [a, b] = pairs;
        const health = attacker ? a.adapter.frame.match.playerHealth : a.adapter.frame.match.opponentHealth;
        console.log({
            latency,
            attacker,
            t,
            submitted,
            health,
            match: a.adapter.frame.match,
            confirmed: pairs.map((p) => p.session.confirmedBoundary),
            rollbacks: pairs.map((p) => p.session.metrics.rollbacks),
            retained: pairs.map((p) => p.session.metrics.retainedSnapshotBytes),
        });
        assert.ok(pairs.every((p) => p.resultConfirmed));
        assert.equal(a.adapter.frame.match.maxHealth, 200);
        assert.equal(a.adapter.frame.match.reason, 'ko');
        assert.equal(health, 0);
        assert.ok(pairs.reduce((s, p) => s + p.session.metrics.rollbacks, 0) > 0);
        assert.deepEqual(a.adapter.frame, b.adapter.frame);
        const clip = a.adapter.takeReplay(a.adapter.frame.match);
        assert.ok(clip, 'confirmed finish has a replay');
        assert.equal(clip.attacker, a.adapter.frame.match.winner);
        assert.deepEqual(clip, b.adapter.takeReplay(b.adapter.frame.match), 'corrected poses and contact must agree');
        assert.equal(a.session.getStateHash(), b.session.getStateHash());
        assert.ok(!events.includes('desync'));
    } finally {
        pairs.forEach((p) => p.close());
    }
}
