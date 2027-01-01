import { createSession, profiles } from '../../sdk/rollback.js';
import { Dojang } from './simulation.js';
import { ReplayHistory } from './replay-history.js';
import { AttackBuffer, ATTACK_BUFFER_SECONDS } from './combat.js';
export class DuelInput {
    static movement(x = 0, z = 0) {
        return Uint8Array.of(
            ...[x, z].map((v) => Math.round(Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0)) * 127) & 255),
        );
    }
    static edge({ attack, jump, clearAttack }) {
        const b = new Uint8Array(16),
            view = new DataView(b.buffer);
        if (jump) b[0] |= 1;
        if (clearAttack) b[0] |= 2;
        if (
            attack &&
            ['light', 'heavy'].includes(attack.kind) &&
            Number.isFinite(attack.age) &&
            attack.age >= 0 &&
            attack.age < ATTACK_BUFFER_SECONDS &&
            ['x', 'y', 'z'].every((k) => Number.isFinite(attack.target?.[k]) && Math.abs(attack.target[k]) <= 12)
        ) {
            b[0] |= attack.kind === 'heavy' ? 8 : 4;
            view.setUint16(1, Math.floor(attack.age * 1e5), true);
            for (const [i, k] of ['x', 'y', 'z'].entries()) view.setFloat32(4 + i * 4, attack.target[k], true);
        }
        return b[0] ? b : null;
    }
    static read({ input, commands }) {
        const signed = (v) => (v > 127 ? v - 256 : v) / 127;
        const r = {
            x: Math.max(-1, signed(input[0])),
            z: Math.max(-1, signed(input[1])),
            jump: false,
            clearAttack: false,
        };
        for (const { payload: b } of commands) {
            if (b.length !== 16 || b[0] & 240) continue;
            if (b[0] & 2) {
                r.clearAttack = true;
                r.attack = null;
            }
            r.jump ||= !!(b[0] & 1);
            if ((b[0] & 12) === 4 || (b[0] & 12) === 8) {
                const d = new DataView(b.buffer, b.byteOffset, b.byteLength),
                    age = d.getUint16(1, true) / 1e5;
                const target = { x: d.getFloat32(4, true), y: d.getFloat32(8, true), z: d.getFloat32(12, true) };
                if (
                    age < ATTACK_BUFFER_SECONDS &&
                    Object.values(target).every((v) => Number.isFinite(v) && Math.abs(v) <= 12)
                )
                    r.attack = { kind: b[0] & 8 ? 'heavy' : 'light', target, age };
            }
        }
        return r;
    }
}
export class PhysicalDuelAdapter {
    #game;
    #history = new ReplayHistory();
    frame;
    constructor(mode = 'sparring') {
        this.#game = new Dojang({ mode: 'online', onlineMode: mode, history: this.#history });
        this.frame = this.#game.snapshot();
    }
    resultTick = null;
    #rows = new Map();
    confirmedView(tick) {
        return this.#rows.get(tick) ?? null;
    }
    takeReplay(match) {
        return this.#history.take(match);
    }
    saveInto(out) {
        out.write(this.#game.checkpoint());
    }
    load(bytes) {
        this.#game.restore(bytes);
        this.frame = this.#game.snapshot();
        this.resultTick = null;
    }
    // Only local history can be restored. Never deserialize a peer's opaque WASM memory.
    validateSnapshot() {
        return false;
    }
    step({ tick, tickRate, inputs }) {
        const [a, b] = inputs.map(DuelInput.read);
        this.frame = this.#game.advance({ ...a, remote: b, dt: 1 / tickRate });
        // Fighter owns a mutable active-kick record; immutable historical HUD rows must not reveal a future contact.
        const stats = (b) => ({
            last: b.last ? { ...b.last, impact: b.last.impact && { ...b.last.impact } } : null,
            hits: b.hits,
            poise: b.poise,
            stamina: b.stamina,
            exhausted: b.exhausted,
            chain: b.chain,
        });
        this.#rows.set(tick + 1, {
            ...stats(this.frame),
            ...(this.#game.contactPose && { contactPose: this.#game.contactPose }),
            opponent: stats(this.frame.opponent),
            match: this.frame.match,
        });
        this.#rows.delete(tick - 40);
        if (this.frame.match.phase === 'result') this.resultTick ??= tick + 1;
        else this.resultTick = null;
    }
    close() {
        this.#game.free();
    }
}
export class PhysicalDuelSession {
    adapter;
    session;
    #held = DuelInput.movement();
    #pending = new AttackBuffer();
    #jumpAt = -Infinity;
    #clear = false;
    constructor({ seat, id, transport, clock, onEvent, mode = 'sparring' }) {
        this.adapter = new PhysicalDuelAdapter(mode);
        this.session = createSession({
            players: ['a', 'b'],
            localPlayerId: seat,
            authorityPlayerId: 'a',
            sessionId: id,
            simulationVersion: mode === 'ring' ? 'human-rapier-ring-v1' : 'human-rapier-canonical-v1',
            recordReplay: false,
            inputSize: 2,
            seed: 1,
            adapter: this.adapter,
            clock,
            onEvent,
            profile: {
                ...profiles.action,
                tickRate: 20,
                baseInputDelayTicks: 0,
                minInputDelayTicks: 0,
                maxInputDelayTicks: 0,
                adaptiveInputDelay: false,
                pacingPolicy: 'none',
                rollbackWindowTicks: 16,
                stateHistorySize: 32,
                confirmedSnapshotIntervalTicks: 1,
                checksumInterval: 20,
            },
        });
        this.session.attachTransport(seat === 'a' ? 'b' : 'a', transport);
    }
    input(command, now) {
        this.#held = DuelInput.movement(command.x, command.z);
        if (command.clearAttack) {
            this.#pending.clear();
            this.#clear = true;
            this.#jumpAt = -Infinity;
        }
        if (command.attack) this.#pending.put(command.attack, now / 1000);
        if (command.jump && Number.isFinite(command.jumpAge ?? 0) && (command.jumpAge ?? 0) >= 0)
            this.#jumpAt = now - 1000 * (command.jumpAge ?? 0);
    }
    poll() {
        this.session.poll();
    }
    advance(now) {
        if (!this.session.ready) return;
        const e = DuelInput.edge({
            attack: this.#pending.take(now / 1000),
            jump: now - this.#jumpAt < ATTACK_BUFFER_SECONDS * 1000,
            clearAttack: this.#clear,
        });
        if (e) this.session.queueCommand(e);
        this.#clear = false;
        this.#jumpAt = -Infinity;
        return this.session.advance(this.#held);
    }
    get resultConfirmed() {
        return this.adapter.resultTick !== null && this.session.confirmedBoundary >= this.adapter.resultTick;
    }
    close() {
        this.session.close();
        this.adapter.close();
    }
}
