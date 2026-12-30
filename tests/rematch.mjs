import assert from 'node:assert/strict';
import { OnlineDuel } from '../src/dojang/online-room.js';
import { createSimulationPacketTransport } from '../sdk/simulation-host.js';

const body = { root: [0, 1, 0], bag: { x: 0, z: 0 }, parts: [] };
function peer(role) {
    const app = [],
        subscribers = new Set(),
        starts = [],
        statuses = [],
        received = [],
        packets = [],
        requests = [];
    let state,
        message,
        worker,
        admissions = 0,
        closed = false;
    const room = {
        role,
        opened: Promise.resolve(),
        subscribe(fn) {
            state = fn;
        },
        app: {
            subscribe(fn) {
                message = fn;
            },
            send(bytes) {
                if (closed) return false;
                app.push(bytes);
                return true;
            },
        },
        transport: {
            subscribe(fn) {
                subscribers.add(fn);
                return () => subscribers.delete(fn);
            },
            send(bytes) {
                packets.push(bytes.slice());
                return true;
            },
        },
        close() {
            closed = true;
            state({ type: 'state', state: 'closed' });
        },
    };
    const host = {
        async start() {},
        send(cmd) {
            if (cmd.type === 'online-start') {
                starts.push(cmd);
                worker = createSimulationPacketTransport({ id: cmd.connectionId, post: (event) => duel.event(event) });
                worker.subscribe((bytes) => received.push(bytes));
            } else if (cmd.type === 'online-close') {
                worker.close();
                worker = null;
            } else worker?.receive(cmd);
            return true;
        },
    };
    const duel = new OnlineDuel(
        (phase) => statuses.push(phase),
        () => admissions++,
        () => {},
        host,
        async (options) => {
            requests.push(options);
            return { room, matchId: 'friends' };
        },
    );
    return {
        duel,
        app,
        starts,
        requests,
        packets,
        statuses,
        received,
        subscribers,
        get admissions() {
            return admissions;
        },
        get generation() {
            return starts.at(-1).connectionId;
        },
        frame(phase = 'fighting', generation = this.generation, winner = null) {
            duel.frame(
                { ...body, opponent: body, net: { confirmed: phase === 'result' ? 10 : 0 }, match: { phase, winner } },
                generation,
            );
        },
        accept(bytes) {
            message(bytes);
        },
        packet(bytes) {
            for (const fn of subscribers) fn(bytes);
        },
        send(bytes) {
            assert.equal(worker.send(bytes), true);
        },
        drop() {
            state({ type: 'state', state: 'interrupted' });
        },
        drain(other) {
            while (app.length) other.accept(app.shift());
        },
    };
}

for (const mode of ['sparring', 'ring']) {
    const a = peer('host'),
        b = peer('join');
    try {
        for (const p of [a, b]) {
            await p.duel.join('test', mode === 'sparring' ? undefined : mode);
            assert.equal(p.requests[0].mode, mode);
            assert.equal(p.starts[0].mode, mode);
            assert.equal(p.duel.mode, mode);
            p.frame();
            assert.equal(p.duel.rematch(), false);
        }
        const old = a.generation;
        a.frame('result');
        a.duel.rematch();
        const stale = a.app[0];
        a.drain(b);
        b.frame('result');
        assert.equal(b.duel.rematchState, 'offered', 'offer can precede remote result');
        assert.equal(a.duel.rematchState, 'waiting');
        a.duel.rematch();
        a.drain(b);
        assert.equal(b.duel.rematchState, 'available');
        assert.equal(b.statuses.at(-1), 'rematch');

        a.duel.rematch();
        a.duel.rematch(); // withdrawal is still in flight while b accepts
        b.accept(a.app.shift());
        b.duel.rematch();
        assert.equal(b.duel.rematchState, 'starting');
        a.drain(b);
        b.drain(a);
        assert.equal(b.duel.rematchState, 'waiting');
        assert.equal(a.duel.rematchState, 'offered');
        assert.equal(a.starts.length, 1);
        assert.equal(b.starts.length, 1);

        const payload = Uint8Array.of(12, 13, 14, 15, 16, 2, 0, 0, 4, 3, 2, 1);
        a.send(payload);
        const previousPacket = a.packets.shift();
        a.duel.rematch();
        a.drain(b);
        assert.equal(b.starts.length, 2);
        assert.equal(a.starts.length, 1);
        b.send(payload);
        a.packet(b.packets.shift());
        assert.equal(a.received.length, 0, 'new packets wait for mutual readiness');
        b.drain(a);
        assert.deepEqual(a.received, [payload]);
        b.packet(previousPacket);
        assert.deepEqual(b.received, [], 'delayed data from previous round discarded');
        a.frame('fighting', old);
        a.duel.event({ type: 'duel-error', generation: old });
        for (const p of [a, b]) {
            assert.equal(p.admissions, 1);
            assert.equal(p.duel.rematchState, 'starting');
            assert.equal(p.duel.sendInput({}), false);
            p.frame();
            p.frame('result');
            p.accept(stale);
            assert.equal(p.duel.rematchState, 'available');
            assert.equal(p.admissions, 2);
            assert.equal(p.subscribers.size, 1);
            p.duel.rematch();
        }
        a.drain(b);
        b.drain(a);
        a.drain(b);
        for (const p of [a, b]) {
            assert.equal(p.requests.length, 1);
            assert.equal(p.starts.length, 3);
            assert.equal(new Set(p.starts.map((s) => s.id)).size, 3);
            assert.ok(p.starts.every((s) => s.mode === mode && s.seat === p.starts[0].seat));
            assert.equal(p.subscribers.size, 1);
        }
        assert.deepEqual(
            a.starts.map((s) => s.id),
            b.starts.map((s) => s.id),
        );
        if (mode === 'sparring') {
            a.frame();
            a.frame('result');
            b.frame();
            b.frame('result');
            b.duel.rematch();
            a.duel.leave();
            a.drain(b);
        } else b.drop();
        assert.equal(b.duel.rematchState, 'left');
        assert.equal(b.statuses.at(-1), 'rematch');
        assert.ok(b.duel.pending && b.duel.active && b.duel.guest);
        assert.equal(b.duel.rematch(), false);
        assert.equal(b.subscribers.size, 0);
    } finally {
        a.duel.leave();
        b.duel.leave();
    }
}
console.log(
    'Separate online queues, early offers, crossing withdrawals, packet ordering, repeated rematches and departures passed.',
);

// A vote for the current court must never consent to a different one.
for (const initial of ['sparring', 'ring']) {
    const a = peer('host'),
        b = peer('join');
    const other = initial === 'ring' ? 'sparring' : 'ring';
    try {
        for (const p of [a, b]) {
            await p.duel.join('test', initial);
            p.frame();
            p.frame('result');
            assert.equal(p.duel.rematch('unknown'), false);
        }
        a.duel.rematch(other);
        b.duel.rematch(initial);
        a.drain(b);
        b.drain(a);
        for (const p of [a, b]) {
            assert.equal(p.duel.rematchState, 'conflict');
            assert.equal(p.duel.mode, initial);
            assert.equal(p.starts.length, 1);
        }
        b.duel.rematch(other);
        b.drain(a);
        assert.equal(a.duel.rematchState, 'starting');
        const wrongMode = a.app.at(-1).slice();
        wrongMode[7] ^= 1;
        b.accept(wrongMode);
        assert.equal(b.starts.length, 1, 'readiness for another mode does not start a round');
        a.drain(b);
        for (const p of [a, b]) {
            assert.equal(p.duel.mode, other);
            assert.equal(p.starts[1].mode, other);
            assert.equal(p.starts[1].seat, p.starts[0].seat);
            assert.equal(p.requests.length, 1);
            p.frame();
            p.frame('result');
        }
        a.duel.rematch(initial);
        a.drain(b);
        assert.equal(b.duel.offeredMode, initial);
        a.duel.rematch(initial);
        a.drain(b);
        assert.equal(b.duel.rematchState, 'available');
        b.duel.rematch(initial);
        b.drain(a);
        a.duel.rematch(initial);
        a.drain(b);
        b.drain(a);
        for (const p of [a, b]) {
            assert.equal(p.starts.length, 3);
            assert.equal(p.starts[2].mode, initial);
            assert.equal(p.requests.length, 1);
        }
    } finally {
        a.duel.leave();
        b.duel.leave();
    }
}
console.log('Rematch mode disagreement, cancellation and switching in both directions passed.');

// The host gets the reliable result first, the guest sees the terminal pose
// first. Repeated delivery, a late old round and a mode swap must all agree.
{
    const a = peer('host'),
        b = peer('join');
    const score = (player, opponent, draw) => {
        assert.deepEqual(a.duel.series, { player, opponent, draw });
        assert.deepEqual(b.duel.series, { player: opponent, opponent: player, draw });
    };
    const finish = (winner) => {
        for (const p of [a, b]) {
            const event = {
                type: 'duel-confirmed',
                generation: p.generation,
                confirmed: 11,
                stable: { ...body, opponent: body, match: { phase: 'result', winner } },
            };
            if (p === a) p.duel.event(event);
            p.frame('result', p.generation, winner);
            p.duel.event(event);
            p.frame('result', p.generation, winner);
        }
    };
    const again = (mode) => {
        const old = a.generation;
        a.duel.rematch(mode);
        a.drain(b);
        b.duel.rematch(mode);
        b.drain(a);
        a.drain(b);
        a.frame();
        b.frame();
        a.frame('result', old, 'player');
    };
    try {
        for (const p of [a, b]) {
            await p.duel.join('test');
            p.frame();
        }
        score(0, 0, 0);
        finish('player');
        score(1, 0, 0);
        again('ring');
        score(1, 0, 0);
        finish('opponent');
        score(1, 1, 0);
        again('sparring');
        finish('draw');
        score(1, 1, 1);
        again('sparring');
        finish('player');
        score(2, 1, 1);
        b.drop();
        score(2, 1, 1);
        a.duel.leave();
        b.duel.leave();
        score(0, 0, 0);
    } finally {
        a.duel.leave();
        b.duel.leave();
    }
}
console.log('Series: mirrored wins, draws, confirmed/pose deduplication, mode changes and reset passed.');
