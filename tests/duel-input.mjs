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
const { DojangInputMailbox } = await import('../src/dojang/input-mailbox.js');
const captured = [],
    box = new DojangInputMailbox((v) => captured.push(v));
box.accept({ x: 1, z: 0 }, 10);
for (let i = 0; i < 100; i++) box.accept({ x: 1, z: 0 }, 10 + i);
assert.equal(captured.length, 1);
assert.equal(captured[0].lane, 'state');
assert.equal(box.takePresentationYield(), false, 'held movement does not request presentation skip');
// Worker can have consumed held movement while its main-thread ACK is delayed.
// Discrete input must reach that available Worker immediately, not at t=150.
box.accept({ x: 0, z: 0, attack: edge('heavy', 0) }, 120);
assert.equal(captured.length, 2);
assert.equal(captured[1].lane, 'edge');
assert.equal(box.takePresentationYield(), true);
assert.equal(box.takePresentationYield(), false, 'missing ACK never persistently stops presentation');
assert.ok(captured[1].attack.age < 0.001);
box.accept({ x: -1, z: 0, attack: edge('light', 0) }, 130);
assert.equal(captured.length, 2, 'only one edge may be in flight');
box.ack('state', 150);
assert.equal(captured[2].lane, 'state');
assert.equal(captured[2].x, -1);
box.ack('edge', 150);
assert.equal(captured[3].lane, 'edge');
assert.equal(box.takePresentationYield(), true, 'newest actual edge gets one bounded yield');
assert.equal(box.takePresentationYield(), false);
assert.equal(captured[3].attack.kind, 'light');
assert.equal(captured[3].x, -1);
assert.ok(Math.abs(captured[3].attack.age - 0.02) < 1e-9);
box.accept({ x: 0, z: 0, jump: true, attack: edge('heavy', 0) }, 155);
box.ack('state', 380);
assert.equal(captured[4].lane, 'state');
assert.equal(captured[4].attack, null);
assert.equal(captured[4].jump, false);
box.ack('edge', 390);
box.ack('state', 390);
assert.equal(captured.length, 5, 'expired edge/jump may not reappear on either acknowledgement');

const clearing = [],
    clearBox = new DojangInputMailbox((c) => clearing.push(c));
clearBox.accept({ x: 0, z: 0, attack: edge('heavy', 0) }, 0);
clearBox.accept({ x: 0, z: 0, attack: edge('light', 0) }, 1);
clearBox.accept({ x: 0, z: 0, clearAttack: true }, 2);
clearBox.ack('edge', 3);
assert.equal(clearing[1].clearAttack, true);
assert.equal(clearing[1].attack, null);
clearBox.accept({ x: 0, z: 0, jump: true, attack: edge('heavy', 0) }, 4);
clearBox.ack('edge', 5);
assert.equal(clearing[2].attack.kind, 'heavy');
assert.equal(clearing[2].clearAttack, false);
assert.equal(clearing[2].jump, true);
assert.ok(Math.abs(clearing[2].jumpAge - 0.001) < 1e-9);
clearBox.ack('edge', 5);
assert.equal(clearing.length, 3);
await READY;
// A movement message was processed immediately by the Worker, but its ACK
// reaches Main 170ms later. The attack itself is fresh at t+10ms. Exercise
// the real two-player rollback/physical game for both canonical roles.
for (const local of [0, 1]) {
    let clock = 0;
    const queue = [],
        receivers = [];
    const pair = [0, 1].map(
        (i) =>
            new PhysicalDuelSession({
                id: 'delayed-state-ack-' + local,
                seat: i ? 'b' : 'a',
                clock: () => clock,
                transport: {
                    send(bytes) {
                        queue.push([1 - i, bytes.slice()]);
                        return true;
                    },
                    subscribe(f) {
                        receivers[i] = f;
                        return () => {};
                    },
                },
            }),
    );
    function deliver() {
        while (queue.length) {
            const [i, bytes] = queue.shift();
            receivers[i]?.(bytes);
        }
        for (const p of pair) p.poll();
    }
    function advance() {
        deliver();
        for (const p of pair) p.advance(clock);
        deliver();
        clock += 50;
    }
    try {
        for (let i = 0; i < 5; i++) advance();
        assert.ok(pair.every((p) => p.session.ready));
        const start = clock,
            sent = [],
            mailbox = new DojangInputMailbox((c) => {
                sent.push(c);
                // Actual input stage consumes the posted message at once.
                pair[local].input(c, clock);
            }),
            view = DuelPerspective.view(pair[local].adapter.frame, local === 1),
            target = view.opponent.parts[1][0];
        mailbox.accept({ x: 0.18, z: 0 }, clock);
        assert.equal(sent[0].lane, 'state');
        clock += 10;
        mailbox.accept(
            DuelPerspective.command({ x: 0, z: 0, attack: { kind: 'light', target, age: 0 } }, local === 1),
            clock,
        );
        assert.equal(sent[1].lane, 'edge');
        assert.ok(sent[1].attack.age < 0.001);
        mailbox.ack('edge', clock);
        clock = start + 50;
        advance();
        const own = (frame) => (local ? frame.opponent : frame);
        assert.ok(
            pair.every((p) => own(p.adapter.frame).last?.id === 1),
            'fresh edge starts real kick before movement ACK',
        );
        while (clock < start + 170) advance();
        mailbox.ack('state', clock);
        for (let i = 0; i < 20; i++) advance();
        assert.ok(
            pair.every((p) => own(p.adapter.frame).last?.id === 1),
            'no stale or extra kick after ACK',
        );
        assert.deepEqual(pair[0].adapter.frame, pair[1].adapter.frame);
        assert.equal(pair[0].session.getStateHash(), pair[1].session.getStateHash());
        const health = local ? pair[0].adapter.frame.match.playerHealth : pair[0].adapter.frame.match.opponentHealth;
        assert.ok(health < pair[0].adapter.frame.match.maxHealth, 'actual opponent damage in both canonical roles');
        console.log('Delayed movement ACK physical witness', { local, health, sent: sent.map((c) => c.lane) });
    } finally {
        pair.forEach((p) => p.close());
    }
}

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
    // Both peers must keep fighting past the old 30-second boundary.
    for (let i = 0; i < 600; i++) step();
    for (const peer of peers) {
        const { match } = peer.adapter.frame;
        assert.equal(match.duration, 60);
        assert.equal(match.phase, 'fighting');
        assert.ok(match.remaining > 25 && match.remaining < 30);
    }
    for (let i = 0; i < 600 && !peers.every((p) => p.resultConfirmed); i++) step();
    const a = peers[0].adapter.frame,
        b = peers[1].adapter.frame;
    assert.deepEqual(a, b);
    assert.equal(a.match.reason, 'time');
    assert.equal(a.match.remaining, 0);
    assert.equal(a.match.winner, 'draw');
    for (const peer of peers) {
        assert.equal(peer.resultConfirmed, true);
        assert.equal(peer.adapter.takeReplay(peer.adapter.frame.match), null, 'no replay after a timed draw');
    }
    assert.equal(DuelPerspective.view(b, true).match.playerHealth, a.match.opponentHealth);
    console.log(
        'One latest edge on its historical tick; strict stale/clear/release; real both-confirmed timed match and opposite seating.',
    );
} finally {
    peers.forEach((p) => p.close());
}
