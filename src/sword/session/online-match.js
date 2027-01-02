import { createDeadlineScheduler } from '../../../sdk/simloop.js';
import { createSimulationPacketTransport } from '../../../sdk/simulation-host.js';
import { DuelClock } from '../../shared/duel-profile.js';
import { SwordSession } from './rollback.js';

export class OnlineMatch {
    deadline = new DuelClock();
    published = -1;
    confirmed = -1;
    sent = new WeakSet();
    constructor({ id, value, epoch, channel }) {
        this.epoch = epoch;
        this.peer = createSimulationPacketTransport({
            id,
            channel,
            post: (packet) => self.postMessage({ epoch, packet }),
        });
        this.duel = new SwordSession({
            seat: value === 'guest' ? 'b' : 'a',
            ring: id.startsWith('sword-ring:'),
            id,
            transport: this.peer,
            clock: () => performance.now(),
            onEvent: (e) => {
                if (['desync', 'history-exhausted'].includes(e.type)) this.error = e.type;
            },
        });
        this.deadline.reset(performance.now());
        this.clock = createDeadlineScheduler({
            getIntervalMs: () => 8,
            maxBacklogTicks: 1,
            pulse: (now) => {
                try {
                    this.tick(now);
                } catch (error) {
                    console.error(error);
                    this.fail();
                }
            },
        });
        this.clock.start();
    }
    fail() {
        self.postMessage({ epoch: this.epoch, failed: true });
        this.close();
    }
    receive({ epoch, type, value }) {
        if (this.closed || this.epoch !== epoch) return;
        if (type === 'packet') this.peer.receive(value);
        else if (!this.ended && ['blade', 'move'].includes(type)) {
            this.duel.input(type, value);
            if (this.duel.controls.edge) this.deadline.pending = true;
        }
    }
    tick(now) {
        const { session: s, adapter: a } = this.duel;
        s.poll();
        if (this.error || s.failure || ['failed', 'disconnected'].includes(s.status)) return this.fail();
        if (!s.ready) {
            this.deadline.reset(now);
            return;
        }
        if (this.ended) return;
        this.deadline.update(now, () => this.duel.advance());
        const boundary = s.confirmedBoundary;
        if (this.published === s.tick && this.confirmed === boundary) return;
        const stable = a.rows.get(boundary);
        if (!stable) return;
        this.published = s.tick;
        const confirmed = [];
        for (let t = this.confirmed + 1; t <= boundary; t++) {
            const row = a.rows.get(t);
            if (!row) continue;
            const frame = { ...row.frame, wounds: row.frame.wounds.slice() };
            for (const [i, w] of row.injuries.entries()) {
                if (!w || this.sent.has(w)) continue;
                if (i === 2) frame.cut = { ...frame.cut, surfaces: w.surfaces };
                else if (frame.wounds[i ^ a.index])
                    frame.wounds[i ^ a.index] = { ...frame.wounds[i ^ a.index], surfaces: w.surfaces };
                this.sent.add(w);
            }
            confirmed.push(frame);
            if (frame.ended) break;
        }
        this.confirmed = boundary;

        // Never reveal a provisional fracture. While topology differs, hold
        // the intact pose. Otherwise both players see their predicted motion.
        const live = a.rows.get(s.tick);
        const predicted = live.injuries.every((w, i) => w === stable.injuries[i]) ? live.frame : stable.frame;
        const done = this.duel.resultConfirmed;
        const base = done ? a.rows.get(a.end).frame : predicted;
        const local = {
            ...base,
            recoveries: stable.frame.recoveries,
            score: stable.frame.score,
            ring: stable.frame.ring,
            result: stable.frame.result,
            ended: done,
            net: { tick: s.tick, confirmed: boundary, rollbacks: s.metrics.rollbacks, direct: this.peer.direct },
        };
        self.postMessage({ epoch: this.epoch, local, confirmed });
        this.ended = done;
    }
    close() {
        if (this.closed) return;
        this.closed = true;
        this.clock.stop();
        this.duel.close();
        this.peer.close();
    }
}
