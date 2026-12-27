import { connectOneToOneMatch } from '../../sdk/transport.js';
import { DuelFrame } from './online-frame.js';
import { AttackBuffer } from './combat.js';

// Guest references an echoed host frame, not a timestamp from another machine.
// This upper bound includes the anchor's outbound transit; late attacks never gain TTL.
export class RemoteSeat {
    #anchors = new Map();
    #seq = 0;
    #x = 0;
    #z = 0;
    #seen = -Infinity;
    #clear = false;
    #jump = false;
    #attacks = new AttackBuffer();
    record(seq, at) {
        this.#anchors.set(seq, at);
        if (this.#anchors.size > 80) this.#anchors.delete(this.#anchors.keys().next().value);
    }
    accept(msg, now) {
        const at = this.#anchors.get(msg.anchor);
        if (
            !Number.isSafeInteger(msg.seq) ||
            msg.seq <= this.#seq ||
            at === undefined ||
            !Number.isFinite(msg.offset) ||
            msg.offset < 0 ||
            !Number.isFinite(msg.x) ||
            !Number.isFinite(msg.z)
        )
            return false;
        const ageMs = now - at - msg.offset;
        if (ageMs < -2 || ageMs > 250) return false;
        this.#seq = msg.seq;
        this.#seen = now;
        this.#x = Math.max(-1, Math.min(1, msg.x));
        this.#z = Math.max(-1, Math.min(1, msg.z));
        if (msg.clear) {
            this.#attacks.clear();
            this.#jump = false;
            this.#clear = true;
        }
        if (msg.jump && ageMs < 150) this.#jump = true;
        if (msg.attack)
            this.#attacks.put({ ...msg.attack, age: msg.attack.age + Math.max(0, ageMs) / 1000 }, now / 1000);
        return true;
    }
    read(now) {
        const lost = now - this.#seen > 250;
        const result = {
            x: lost ? 0 : this.#x,
            z: lost ? 0 : this.#z,
            jump: !lost && this.#jump,
            clearAttack: this.#clear || lost,
            attack: lost ? null : this.#attacks.take(now / 1000),
        };
        this.#jump = this.#clear = false;
        return result;
    }
}

export class OnlineDuel {
    static url = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
    static #encoder = new TextEncoder();
    static #decoder = new TextDecoder();
    #request;
    #room;
    #timer;
    #status;
    #start;
    #receive;
    #anchor = 0;
    #at = 0;
    #seq = 0;
    #lastSent = -Infinity;
    #lastFrame = -Infinity;
    #remote = new RemoteSeat();
    #active = false;
    constructor(status, start, receive) {
        this.#status = status;
        this.#start = start;
        this.#receive = receive;
    }
    get pending() {
        return !!this.#request;
    }
    get active() {
        return this.#active;
    }
    get guest() {
        return this.#room?.role === 'join';
    }
    async join(version) {
        this.leave();
        const request = (this.#request = new AbortController());
        this.#status('search');
        try {
            const { room } = await connectOneToOneMatch({
                url: OnlineDuel.url,
                gameCode: 'taekwondo',
                version,
                mode: 'sparring',
                signal: request.signal,
                onQueued: () => this.#status('waiting'),
            });
            if (this.#request !== request) {
                room.close();
                return;
            }
            this.#room = room;
            this.#status('pair');
            room.app.subscribe((bytes) => {
                if (this.#room === room) this.#message(bytes);
            });
            room.subscribe((e) => {
                if (this.#room === room && e.type === 'state' && ['failed', 'interrupted', 'closed'].includes(e.state))
                    this.leave('disconnected');
            });
            await room.opened;
            if (this.#room !== room) return;
            const began = performance.now();
            this.#timer = setInterval(() => {
                if (this.#active) return;
                if (performance.now() - began > 12000) {
                    this.leave('disconnected');
                    return;
                }
                if (this.guest) this.#send({ t: 'ready' });
            }, 150);
            if (this.guest) this.#send({ t: 'ready' });
        } catch {
            if (this.#request === request) this.leave('failed');
        }
    }
    #send(data) {
        return this.#room?.app.send(OnlineDuel.#encoder.encode(JSON.stringify(data))) ?? false;
    }
    #message(bytes) {
        if (bytes.length > (this.guest ? 64000 : 700)) return;
        let m;
        try {
            m =
                this.guest && bytes[0] === 0xd1
                    ? DuelFrame.unpack(bytes)
                    : JSON.parse(OnlineDuel.#decoder.decode(bytes));
        } catch {
            return;
        }
        if (!m || typeof m !== 'object') return;
        if (m.t === 'quit') {
            this.leave('disconnected');
            return;
        }
        if (!this.guest && m.t === 'ready' && !this.#active) {
            this.#active = true;
            this.#start();
            return;
        }
        if (!this.guest && m.t === 'input' && this.#active) {
            this.#remote.accept(m, performance.now());
            return;
        }
        if (
            this.guest &&
            m.t === 'state' &&
            Number.isSafeInteger(m.seq) &&
            m.seq > this.#anchor &&
            OnlineDuel.validFrame(m.f)
        ) {
            this.#anchor = m.seq;
            this.#at = performance.now();
            if (!this.#active) {
                this.#active = true;
                this.#start();
            }
            this.#receive(OnlineDuel.forGuest(m.f));
        }
    }
    static validFrame(f) {
        const body = (b) =>
            Array.isArray(b?.root) &&
            b.root.length === 3 &&
            b.root.every(Number.isFinite) &&
            Array.isArray(b.parts) &&
            b.parts.length > 0 &&
            b.parts.length <= 64 &&
            b.parts.every(
                (p) =>
                    Array.isArray(p) &&
                    p.length === 2 &&
                    [p[0]?.x, p[0]?.y, p[0]?.z, p[1]?.x, p[1]?.y, p[1]?.z, p[1]?.w].every(Number.isFinite),
            );
        return (
            !!f?.match && body(f) && body(f.opponent) && Number.isFinite(f.match.remaining) && Number.isFinite(f.clock)
        );
    }
    static forGuest(f) {
        const { opponent, match, ...blue } = f;
        return {
            ...opponent,
            redSeat: true,
            opponent: blue,
            targetPoise: blue.poise,
            match: {
                ...match,
                playerHealth: match.opponentHealth,
                opponentHealth: match.playerHealth,
                winner: match.winner === 'player' ? 'opponent' : match.winner === 'opponent' ? 'player' : match.winner,
            },
        };
    }
    publish(f) {
        const now = performance.now();
        if (!f.match || !this.#active || this.guest || (now - this.#lastFrame < 48 && f.match.phase === 'fighting'))
            return;
        if (this.#room.app.bufferedAmount > 32768 && f.match.phase !== 'result') return;
        this.#lastFrame = now;
        const seq = ++this.#seq;
        this.#remote.record(seq, now);
        this.#room.app.send(DuelFrame.pack(seq, f));
    }
    sendInput(c, now) {
        if (!this.#active || !this.guest || !this.#anchor || this.#room.app.bufferedAmount > 4096) return false;
        if (!c.clearAttack && !c.jump && !c.attack && now - this.#lastSent < 32) return false;
        this.#lastSent = now;
        return this.#send({
            t: 'input',
            seq: ++this.#seq,
            anchor: this.#anchor,
            offset: now - this.#at,
            x: c.x,
            z: c.z,
            jump: c.jump,
            clear: c.clearAttack,
            attack: c.attack,
        });
    }
    remote(now) {
        return this.#remote.read(now);
    }
    leave(status = 'idle') {
        const room = this.#room,
            request = this.#request;
        this.#room = this.#request = null;
        clearInterval(this.#timer);
        if (room && !room.closed) {
            try {
                room.app.send(OnlineDuel.#encoder.encode('{"t":"quit"}'));
            } catch {
                // The channel may already have closed on the remote side.
            }
            room.close();
        }
        request?.abort();
        this.#active = false;
        this.#anchor = this.#seq = 0;
        this.#lastSent = this.#lastFrame = -Infinity;
        this.#remote = new RemoteSeat();
        this.#status(status);
    }
}
