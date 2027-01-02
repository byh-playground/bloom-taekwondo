import { SwordLab, HZ, READY } from '../simulation/world.js';
import { FruitLab } from '../simulation/fruit.js';
import { OnlineMatch } from './online-match.js';
import { Seat } from '../input/seat.js';
import { createDeadlineScheduler } from '../../../sdk/simloop.js';

class Match {
    seat = new Seat(0);
    sent = new WeakSet();
    tick = 0;
    constructor(mode, epoch) {
        this.epoch = epoch;
        this.mode = mode;
        this.world =
            mode === 'fruit' ? new FruitLab() : new SwordLab({ sparring: mode !== 'practice', ring: mode === 'ring' });
        this.clock = createDeadlineScheduler({
            getIntervalMs: () => 1000 / 60,
            maxBacklogTicks: 6,
            pulse: (_, { due }) => this.advance(Math.max(1, due)),
        });
        this.admitted = mode !== 'ring';
        if (this.admitted) this.clock.start();
        else this.publish();
    }
    close() {
        this.clock?.stop();
        this.world?.world.free();
    }
    receive(data) {
        if (data.epoch !== this.epoch) return;
        if (data.type === 'presented' && !this.admitted) {
            this.admitted = true;
            this.clock.start();
        } else if (data.type === 'paused') {
            if (data.value) this.clock.stop();
            else if (this.admitted && !this.ended && !this.clock.running) this.clock.start();
        } else if (!this.ended && this.mode !== 'demo') this.seat.apply(this.world, data);
    }
    demonstrate() {
        const w = this.world;
        const aim = (x, y) =>
            this.seat.apply(w, { type: 'blade', value: { kind: 'hover', point: { x, y, rayX: 0.61, rayY: 0.5 } } });
        const cue = w.incoming();
        if (cue && this.block === undefined) aim(cue.x * 0.71, cue.y * 0.71);
        if (w.result?.impulse) this.block ??= this.tick;
        if (this.block === undefined) return;
        const elapsed = this.tick - this.block;
        if (elapsed === 0) aim(-1.1, 0.62);
        if (elapsed === 9) this.seat.apply(w, { type: 'blade', value: { kind: 'heavy' } });
        if (elapsed === 76) aim(1.15, 0.2);
        if (elapsed === 91) this.seat.apply(w, { type: 'blade', value: { kind: 'light' } });
    }
    advance(due) {
        const w = this.world;
        for (let n = 0; n < due && !this.ended; n++) {
            const slow = w.cut && !w.pause && w.cut.age < 0.24 * HZ;
            if (this.mode === 'demo' && !w.cut) this.demonstrate();
            this.tick++;
            for (let i = 0; i < (slow ? 1 : HZ / 60); i++) w.step(this.seat.move);
            if (w.ended) {
                this.ended = true;
                this.clock.stop();
            }
        }
        this.publish();
    }
    publish() {
        const w = this.world;
        const local = w.snapshot();
        for (const [i, injury] of [...w.wounds, w.cut].entries()) {
            if (!injury || this.sent.has(injury)) continue;
            const target = i === 2 ? local.cut : local.wounds[i];
            if (!target) continue;
            target.surfaces = injury.surfaces;

            this.sent.add(injury);
        }
        local.tick = this.tick;
        local.ended = !!this.ended;
        self.postMessage({ epoch: this.epoch, local });
    }
}
READY.then(() => {
    let match;
    self.onmessage = ({ data }) => {
        if (data.type === 'start') {
            match?.close();
            match = data.id ? new OnlineMatch(data) : new Match(data.value, data.epoch);
        } else match?.receive(data);
    };
    self.postMessage({ ready: true });
}).catch((error) =>
    setTimeout(() => {
        throw error;
    }),
);
