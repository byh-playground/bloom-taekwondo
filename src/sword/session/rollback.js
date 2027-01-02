import { SampleAxis } from '../../../sdk/simloop.js';
import { Stroke } from '../simulation/stroke.js';
import { createSession } from '../../../sdk/rollback.js';
import { duelProfile } from '../../shared/duel-profile.js';
import { Vector3 } from 'three';
import { SwordLab, HZ } from '../simulation/world.js';
import { Seat } from '../input/seat.js';

const encoder = new TextEncoder(),
    decoder = new TextDecoder();
const vector = (_, v) => (v instanceof Vector3 ? { $v: v.toArray() } : v);
const revive = (_, v) => (v?.$v ? new Vector3().fromArray(v.$v) : v);

// A click carries its own cursor sample: moving again in the same 50ms
// interval must neither change the swing angle nor release a guarded click.
class SwordInput {
    static size = 19;
    held = new Uint8Array(SwordInput.size);
    edge = null;
    axes = [new SampleAxis(0.01), new SampleAxis(0.01), new SampleAxis(0.002), new SampleAxis(0.002)];
    raw = new Uint8Array(17);
    capture(point) {
        this.canStrike = Stroke.outside(point);

        const view = new DataView(this.raw.buffer);
        const reduced = {};
        for (const [i, k] of ['x', 'y', 'rayX', 'rayY'].entries()) {
            view.setFloat32(1 + i * 4, point[k], true);
            reduced[k] = Math.fround(this.axes[i].sample(point[k]));
        }
        // Neither a guard boundary nor a change of guard direction may be rounded away.
        const preserve = this.canStrike !== Stroke.outside(reduced) || Stroke.mark(point) !== Stroke.mark(reduced);
        // Nudge only if float32 conversion itself crosses the guard boundary.
        if (Stroke.outside({ x: view.getFloat32(1, true), y: view.getFloat32(5, true) }) !== this.canStrike) {
            const scale = this.canStrike ? 1.0000002 : 0.9999998;
            view.setFloat32(1, point.x * scale, true);
            view.setFloat32(5, point.y * scale, true);
        }
        const held = new DataView(this.held.buffer);
        for (const [i, k] of ['x', 'y', 'rayX', 'rayY'].entries())
            held.setFloat32(3 + i * 4, preserve ? view.getFloat32(1 + i * 4, true) : reduced[k], true);
    }
    update(type, value) {
        if (type === 'move') {
            this.held[0] = Math.round(value.x * 127);
            this.held[1] = Math.round(value.z * 127);
        } else if (value.kind === 'cancel') {
            this.edge = null;
            this.held.fill(0, 2);
            for (const axis of this.axes) axis.reset();
        } else if (value.kind === 'hover') {
            if (
                !['x', 'y', 'rayX', 'rayY'].every(
                    (k) => Number.isFinite(value.point?.[k]) && Math.abs(value.point[k]) < 64,
                )
            )
                return;
            this.held[2] = 1;
            this.capture(value.point);
        } else if (['light', 'heavy'].includes(value.kind) && this.held[2] && this.canStrike) {
            this.edge = this.raw.slice();
            this.edge[0] = value.kind === 'heavy' ? 2 : 1;
        }
    }
    static aim(seat, world, data) {
        if (data[0] === 0) {
            seat.apply(world, { type: 'blade', value: { kind: 'cancel' } });
            return;
        }
        const view = new DataView(data.buffer, data.byteOffset, data.length);
        const [x, y, rayX, rayY] = [1, 5, 9, 13].map((offset) => view.getFloat32(offset, true));
        if (![x, y, rayX, rayY].every((n) => Number.isFinite(n) && Math.abs(n) < 64)) return false;
        seat.apply(world, { type: 'blade', value: { kind: 'hover', point: { x, y, rayX, rayY } } });
        return true;
    }
    static apply(seat, world, { input, commands }) {
        const move = new DataView(input.buffer, input.byteOffset, 2);
        seat.apply(world, { type: 'move', value: { x: move.getInt8(0) / 127, z: move.getInt8(1) / 127 } });
        for (const { payload } of commands) {
            if (payload.length !== 17 || ![1, 2].includes(payload[0])) continue;
            if (this.aim(seat, world, payload))
                seat.apply(world, { type: 'blade', value: { kind: payload[0] === 2 ? 'heavy' : 'light' } });
        }
        this.aim(seat, world, input.subarray(2));
    }
}
export class SwordAdapter {
    seats = [new Seat(0), new Seat(1)];
    boundary = 0;
    rows = new Map();
    end = null;
    constructor(index, ring = false) {
        this.index = index;
        this.game = new SwordLab({ dual: true, ring });
        this.record();
    }
    record() {
        const g = this.game;
        const frame = g.snapshot(this.index);
        frame.tick = this.boundary * (60 / duelProfile.tickRate);
        frame.ended = !!this.end;
        // Fracture geometry stays local and immutable. Only ages and Rapier
        // handles rewind. Each retained boundary owns a reference, not a mesh copy.
        const injuries = [...g.wounds, g.cut];
        this.rows.set(this.boundary, { frame, injuries });
        this.rows.delete(this.boundary - duelProfile.stateHistorySize - 2);
        this.frame = frame;
    }
    saveInto(out) {
        const meta = encoder.encode(
            JSON.stringify({ boundary: this.boundary, end: this.end, state: this.game.capture() }, vector),
        );
        const size = new Uint8Array(4);
        new DataView(size.buffer).setUint32(0, meta.length, true);
        out.write(size);
        out.write(meta);
        out.write(this.physics ?? this.game.world.takeSnapshot());
    }
    validateSnapshot() {
        return false;
    }
    load(bytes) {
        const offset = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
        const { boundary, end, state } = JSON.parse(decoder.decode(bytes.subarray(4, offset)), revive);
        const row = this.rows.get(boundary);
        this.physics = bytes.slice(offset);
        this.game.restore(this.physics, state, row.injuries);
        this.boundary = boundary;
        this.frame = row.frame;
        this.end = end;
        // Historical GameKit queries return to the original row after sampling.
        // Resimulation replaces rows by tick and record() bounds retention.
    }
    step({ tick, tickRate, inputs }) {
        const g = this.game;
        if (!this.end) {
            inputs.forEach((payload, i) => SwordInput.apply(this.seats[i], g, payload));
            for (let n = 0; n < HZ / tickRate; n++) {
                if (!g.pause) this.physics = null;
                g.step(this.seats[0].move, this.seats[1].move);
                if (g.ended) {
                    this.end = tick + 1;
                    break;
                }
                if (g.cut && !g.pause && g.cut.age < 0.24 * HZ) n++;
            }
            // A snapshot reload rebuilds Rapier handle tables. A peer that
            // never rewound can otherwise serialize newly fractured bodies
            // in a different order. Begin every moving tick from the same
            // representation as replay. Reuse bytes during a frozen pause.
            if (!this.physics) {
                this.physics = g.world.takeSnapshot();
                if (!this.end) g.restore(this.physics, g.capture(), [...g.wounds, g.cut]);
            }
        }
        this.boundary = tick + 1;
        this.record();
    }
    close() {
        this.rows.clear();
        this.game.world.free();
    }
}
export class SwordSession {
    controls = new SwordInput();
    constructor({ seat, id, transport, clock, onEvent, ring = false }) {
        this.adapter = new SwordAdapter(seat === 'a' ? 0 : 1, ring);
        this.session = createSession({
            players: ['a', 'b'],
            localPlayerId: seat,
            authorityPlayerId: 'a',
            sessionId: id,
            simulationVersion: ring ? 'sword-ring-rapier-v2' : 'sword-rapier-v1',
            recordReplay: false,
            inputSize: SwordInput.size,
            seed: 1,
            adapter: this.adapter,
            clock,
            onEvent,
            profile: duelProfile,
        });
        this.session.attachTransport(seat === 'a' ? 'b' : 'a', transport);
    }
    input(type, value) {
        this.controls.update(type, value);
    }
    advance() {
        if (!this.session.ready) return;
        if (this.controls.edge) {
            this.session.queueCommand(this.controls.edge);
            this.controls.edge = null;
        }
        return this.session.advance(this.controls.held);
    }
    get resultConfirmed() {
        return !!this.adapter.end && this.session.confirmedBoundary >= this.adapter.end;
    }
    close() {
        this.session.close();
        this.adapter.close();
    }
}
