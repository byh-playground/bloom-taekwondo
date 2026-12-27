import assert from 'node:assert/strict';
import { DuelInput, PhysicalDuelSession } from '../src/dojang/duel-rollback.js';
import { DuelPerspective } from '../src/dojang/duel-perspective.js';
import { READY } from '../src/rig.js';
const aim = { x: 0.5, y: 1.3, z: 0 },
    edge = (kind, age) => ({ kind, age, target: aim });
assert.equal(DuelInput.edge({ attack: edge('heavy', 0.15) }), null);
assert.equal(DuelInput.edge({ attack: edge('light', -0.1) }), null);
assert.equal(DuelInput.edge({ attack: { ...edge('heavy', 0), target: { ...aim, x: 300 } } }), null);
assert.equal(DuelInput.read({ input: DuelInput.movement(-1, 0.5), commands: [] }).attack, undefined);
const { DuelMailbox } = await import('../src/dojang/duel-mailbox.js');
const captured = [],
    box = new DuelMailbox((v) => captured.push(v));
box.accept({ x: 1, z: 0 }, 10);
for (let i = 0; i < 100; i++) box.accept({ x: 1, z: 0 }, 10 + i);
box.accept({ x: 0, z: 0, attack: edge('heavy', 0) }, 120);
box.accept({ x: -1, z: 0, attack: edge('light', 0) }, 130);
assert.equal(captured.length, 1);
box.ack(150);
assert.equal(captured.length, 2);
assert.equal(captured[1].attack.kind, 'light');
assert.equal(captured[1].x, -1);
box.accept({ x: 0, z: 0, jump: true, attack: edge('heavy', 0) }, 155);
box.ack(380);
assert.equal(captured[2].attack, null);
assert.equal(captured[2].jump, false);
box.ack(390);
assert.equal(captured.length, 3);
await READY;
let now = 0;
const pending = [],
    listeners = [];
const peers = [0, 1].map(
    (i) =>
        new PhysicalDuelSession({
            id: 'check',
            seat: i ? 'b' : 'a',
            clock: () => now,
            transport: {
                send(bytes) {
                    pending.push([1 - i, bytes.slice()]);
                    return true;
                },
                subscribe(f) {
                    listeners[i] = f;
                    return () => {};
                },
            },
        }),
);
const pump = () => {
    while (pending.length) {
        const [i, b] = pending.shift();
        listeners[i]?.(b);
    }
    for (const p of peers) p.poll();
};
const step = () => {
    pump();
    for (const p of peers) p.advance(now);
    pump();
    now += 50;
};
try {
    for (let i = 0; i < 5; i++) step();
    // Initial default positions are already in striking range. Stale input cannot reappear.
    peers[1].input({ attack: edge('heavy', 0) }, now);
    now += 225;
    step();
    assert.equal(peers[1].adapter.frame.opponent.last, null);
    peers[1].input({ attack: edge('heavy', 0) }, now);
    peers[1].input({ attack: edge('light', 0) }, now + 1);
    now += 2;
    step();
    const row = peers[1].adapter.confirmedView(peers[1].session.tick);
    assert.equal(row.opponent.last.id, 1);
    assert.equal(row.opponent.last.hit, false);
    const before = structuredClone(row);
    assert.notEqual(row.opponent.last, peers[1].adapter.frame.opponent.last);
    for (let i = 0; i < 60; i++) step();
    assert.deepEqual(row, before);
    assert.equal(peers[0].adapter.frame.opponent.last.id, 1);
    assert.equal(peers[0].adapter.frame.opponent.last.kind, 'light');
    peers[0].input({ attack: edge('light', 0) }, now);
    peers[0].input({ clearAttack: true }, now + 1);
    now += 2;
    step();
    for (let i = 0; i < 5; i++) step();
    assert.equal(peers[0].adapter.frame.last, null);
    for (let i = 0; i < 600; i++) step();
    const a = peers[0].adapter.frame,
        b = peers[1].adapter.frame;
    assert.deepEqual(a, b);
    assert.equal(a.match.reason, 'time');
    assert.equal(peers[0].resultConfirmed, true);
    assert.equal(DuelPerspective.view(b, true).match.playerHealth, a.match.opponentHealth);
    console.log(
        'One latest edge on its historical tick; strict stale/clear/release; real both-confirmed timed match and opposite seating.',
    );
} finally {
    peers.forEach((p) => p.close());
}
