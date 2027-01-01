import { createSession } from '../../../sdk/rollback.js';
import { duelProfile } from '../../shared/duel-profile.js';
import { Vector3, Quaternion } from 'three';
import { JudoRound } from '../simulation/round.js';
import { HZ } from '../simulation/world.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Preserve the live control vectors, including a pivot's unset support time.
// Three's Quaternion.toJSON runs before the replacer, hence the holder lookup.
function encodeField(key, value) {
    const field = this[key];
    if (field instanceof Vector3) return { $v: field.toArray() };
    if (field instanceof Quaternion) return { $q: field.toArray() };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $n: String(value) };
    if (Object.is(value, -0)) return { $n: '-0' };
    return value;
}
function decodeField(_, value) {
    if (value?.$v) return new Vector3().fromArray(value.$v);
    if (value?.$q) return new Quaternion().fromArray(value.$q);
    if (value?.$n) return Number(value.$n);
    return value;
}

// All controls are continuous holds. The selected leg is an identity, not
// a camera-space coordinate. The authority chooses the moving foot on entry.
const axes = ['x', 'z', 'px', 'pz', 'dx', 'dy', 'dz'];
export class JudoInput {
    static size = axes.length + 1;
    static encode(sample) {
        const bytes = new Uint8Array(this.size);
        for (const [i, key] of axes.entries()) {
            const n = sample[key];
            bytes[i] = Number.isFinite(n) ? Math.round(Math.max(-1, Math.min(1, n)) * 127) : 0;
        }
        const leg = Number.isInteger(sample.leg) && sample.leg >= 1 && sample.leg <= 4 ? sample.leg : 0;
        bytes[axes.length] = leg | (sample.turn ? 8 : 0);
        return bytes;
    }
    static decode(bytes) {
        const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const flags = bytes[axes.length];
        const leg = flags & 7;
        const sample = { turn: !!(flags & 8), leg: leg <= 4 ? leg : 0 };
        for (const [i, key] of axes.entries()) sample[key] = Math.max(-1, data.getInt8(i) / 127);
        return sample;
    }
}

export class JudoAdapter {
    boundary = 0;
    rows = new Map();
    end = null;
    constructor(index) {
        this.index = index;
        this.game = new JudoRound('online');
        this.record();
    }
    record() {
        this.frame = this.game.frame(this.index);
        if (this.frame.ended) this.end ??= this.boundary;
        this.rows.set(this.boundary, this.frame);
        this.rows.delete(this.boundary - duelProfile.stateHistorySize - 2);
    }
    saveInto(out) {
        const meta = encoder.encode(
            JSON.stringify({ boundary: this.boundary, end: this.end, state: this.game.capture() }, encodeField),
        );
        const size = new Uint8Array(4);
        new DataView(size.buffer).setUint32(0, meta.length, true);
        out.write(size);
        out.write(meta);
        out.write(this.physics ?? this.game.world.takeSnapshot());
    }
    // Roll back only from locally retained states. Never trust a peer's WASM image.
    validateSnapshot() {
        return false;
    }
    load(bytes) {
        const offset = 4 + new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
        const { boundary, end, state } = JSON.parse(decoder.decode(bytes.subarray(4, offset)), decodeField);
        this.physics = bytes.slice(offset);
        this.game.restore(this.physics, state);
        this.boundary = boundary;
        this.end = end;
        this.frame = this.rows.get(boundary);
    }
    step({ tick, tickRate, inputs }) {
        if (this.end === null) {
            this.physics = null;
            const controls = inputs.map(({ input }) => JudoInput.decode(input));
            for (let n = 0; n < HZ / tickRate; n++) this.game.step(controls);
        }
        this.boundary = tick + 1;
        this.record();
    }
    close() {
        this.rows.clear();
        this.game.close();
    }
}
export class JudoSession {
    held = new Uint8Array(JudoInput.size);
    constructor({ seat, id, transport, clock, onEvent }) {
        this.adapter = new JudoAdapter(seat === 'a' ? 0 : 1);
        this.session = createSession({
            players: ['a', 'b'],
            localPlayerId: seat,
            authorityPlayerId: 'a',
            sessionId: id,
            simulationVersion: 'judo-rapier-v1',
            recordReplay: false,
            inputSize: JudoInput.size,
            seed: 1,
            adapter: this.adapter,
            clock,
            onEvent,
            profile: duelProfile,
        });
        this.session.attachTransport(seat === 'a' ? 'b' : 'a', transport);
    }
    input(value) {
        this.held = JudoInput.encode(value);
    }
    advance() {
        if (this.session.ready) return this.session.advance(this.held);
    }
    get resultConfirmed() {
        return this.adapter.end !== null && this.session.confirmedBoundary >= this.adapter.end;
    }
    close() {
        this.session.close();
        this.adapter.close();
    }
}
