import { SwordLab, HZ, READY } from '../simulation/world.js';
import { SliceMesh } from '../simulation/slice.js';
import { Seat } from '../input/seat.js';
import { Vector3 } from 'three';
import { createDeadlineScheduler } from '../../../sdk/simloop.js';

// Only the authority advances Rapier. A guest rebuilds presentation meshes
// from the contact plane and source pose once, without simulating a second hit.
class GuestSurfaces {
    previous = [null, null];
    restore(frame) {
        // A resumed peer may have missed the first arm cut. Rebuild the
        // retained skin before applying the final cut, in contact order.
        if (frame.rebuild) {
            this.previous = [null, null];
            for (const { recipe, victim } of frame.rebuild) {
                this.restore({ wounds: [{ recipe, victim }], cut: null });
            }
            delete frame.rebuild;
        }
        for (const injury of [...frame.wounds, frame.cut]) {
            if (!injury?.recipe) continue;
            const { parts, part, point, normal, previous } = injury.recipe;
            const prior = previous && {
                surfaces: this.previous[injury.victim],
                fragments: [{ transforms: () => previous }],
            };
            const mesh = new SliceMesh(parts, part, new Vector3().copy(point), new Vector3().copy(normal), prior);
            this.previous[injury.victim] = injury.surfaces = mesh.pieces().map((p) => p.surfaces);
            delete injury.recipe;
        }
        return frame;
    }
}
class Match {
    seats = [new Seat(0), new Seat(1)];
    sent = new WeakSet();
    tick = 0;
    constructor(mode, epoch) {
        this.epoch = epoch;
        this.mode = mode;
        if (mode === 'guest') {
            this.geometry = new GuestSurfaces();
            return;
        }
        this.world = new SwordLab({ sparring: mode !== 'practice', dual: mode === 'host' });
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
        if (this.geometry) {
            if (data.type === 'frame')
                self.postMessage({ epoch: this.epoch, local: this.geometry.restore(data.value) });
            return;
        }
        if (data.type === 'resync' && this.world.dual) {
            const w = this.world;
            const remote = w.snapshot(1);
            remote.tick = this.tick;
            remote.ended = !!this.ended;
            remote.rebuild = [];
            for (const [i, wound] of w.wounds.entries()) {
                if (!wound) continue;
                const victim = 1 - i;
                if (remote.wounds[victim]) remote.wounds[victim].recipe = wound.recipe;
                else remote.rebuild.push({ recipe: wound.recipe, victim });
            }
            if (remote.cut) remote.cut.recipe = w.cut.recipe;
            self.postMessage({ epoch: this.epoch, remote });
            return;
        }
        if (data.type === 'paused') {
            if (data.value) this.clock.stop();
            else if (!this.ended && !this.clock.running) this.clock.start();
        } else if (!this.ended && this.mode !== 'demo') this.seats[data.seat].apply(this.world, data);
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
            for (let i = 0; i < (slow ? 1 : HZ / 60); i++)
                w.step(this.seats[0].move, w.dual ? this.seats[1].move : null);
            if ((this.mode === 'demo' && w.cut) || w.cut?.finished) {
                this.ended = true;
                this.clock.stop();
            }
        }
        const local = w.snapshot();
        const fresh = [...w.wounds, w.cut].some((x) => x && !this.sent.has(x));
        const remote =
            w.dual && (this.tick % 2 === 0 || fresh || this.ended || this.last !== w.serial) ? w.snapshot(1) : null;
        this.last = w.serial;
        for (const [i, injury] of [...w.wounds, w.cut].entries()) {
            if (!injury || this.sent.has(injury)) continue;
            const target = i === 2 ? local.cut : local.wounds[i];
            if (!target) continue;
            target.surfaces = injury.surfaces;
            if (remote) (i === 2 ? remote.cut : remote.wounds[1 - i]).recipe = injury.recipe;
            this.sent.add(injury);
        }
        for (const frame of [local, remote])
            if (frame) {
                frame.tick = this.tick;
                frame.ended = !!this.ended;
            }
        self.postMessage({ epoch: this.epoch, local, remote });
    }
}
READY.then(() => {
    let match;
    self.onmessage = ({ data }) => {
        if (data.type === 'start') {
            match?.close();
            match = new Match(data.value, data.epoch);
        } else match?.receive(data);
    };
    self.postMessage({ ready: true });
}).catch((error) =>
    setTimeout(() => {
        throw error;
    }),
);
