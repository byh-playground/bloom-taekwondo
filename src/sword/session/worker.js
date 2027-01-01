import { SwordLab, HZ, READY } from '../simulation/world.js';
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
        this.world = new SwordLab({ sparring: mode !== 'practice' });
        this.clock = createDeadlineScheduler({
            getIntervalMs: () => 1000 / 60,
            maxBacklogTicks: 6,
            pulse: (_, { due }) => this.advance(Math.max(1, due)),
        });
        this.clock.start();
    }
    close() {
        this.clock?.stop();
        this.world?.world.free();
    }
    receive(data) {
        if (data.epoch !== this.epoch) return;
        if (data.type === 'paused') {
            if (data.value) this.clock.stop();
            else if (!this.ended && !this.clock.running) this.clock.start();
        } else if (!this.ended && this.mode !== 'demo') this.seat.apply(this.world, data);
    }
    advance(due) {
        const w = this.world;
        for (let n = 0; n < due && !this.ended; n++) {
            const slow = w.cut && !w.pause && w.cut.age < 0.24 * HZ;
            if (this.mode === 'demo' && !w.cut) {
                if (w.warning && !w.blades[0].attack) {
                    const pose = w.rival.plan;
                    if (pose) w.input('hover', { x: pose.x * 0.55, y: pose.y * 0.55 });
                }
                if (this.tick % 180 === 95) w.input('hover', { x: -1.1, y: 0.62 });
                if (this.tick % 180 === 110) w.input('heavy');
            }
            this.tick++;
            for (let i = 0; i < (slow ? 1 : HZ / 60); i++) w.step(this.seat.move);
            if ((this.mode === 'demo' && w.cut) || w.cut?.finished) {
                this.ended = true;
                this.clock.stop();
            }
        }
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
