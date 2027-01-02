import { createDeadlineScheduler } from '../../../sdk/simloop.js';
import { HZ, READY } from '../simulation/world.js';
import { JudoRound } from '../simulation/round.js';
import { OnlineMatch } from './online-match.js';

const localRate = 60;
// The home screen supplies only controller input to an ordinary AI match.
function demonstration(tick) {
    if (tick < 104) return { x: 1 };
    if (tick < 130) return { x: 1, turn: true, leg: 2 };
    if (tick < 135) return { turn: true, leg: 2 };
    if (tick < 165) return { turn: tick < 159, leg: 2, dy: 0.55 };
    return {};
}
class LocalMatch {
    inputs = [{}, {}];
    constructor({ value, epoch }) {
        this.epoch = epoch;
        this.mode = value;
        this.round = new JudoRound(value === 'demo' ? 'ai' : value);
        this.clock = createDeadlineScheduler({
            getIntervalMs: () => 1000 / localRate,
            maxBacklogTicks: 6,
            pulse: (_, { due }) => this.advance(Math.max(1, due)),
        });
        this.publish();
        this.clock.start();
    }
    publish() {
        const local = this.round.frame(0);
        this.ended = local.ended;
        self.postMessage({ epoch: this.epoch, local });
    }
    advance(due) {
        for (let n = 0; n < due * (HZ / localRate); n++) {
            if (this.mode === 'demo') this.inputs[0] = demonstration(this.round.elapsed);
            this.round.step(this.inputs);
        }
        this.publish();
        if (this.ended) this.clock.stop();
    }
    receive({ type, value }) {
        if (type === 'paused') {
            if (value) {
                this.inputs[0] = {};
                this.clock.stop();
            } else if (!this.ended && !this.clock.running) this.clock.start();
        } else if (type === 'input' && this.mode !== 'demo' && !this.ended) this.inputs[0] = value;
    }
    close() {
        this.clock.stop();
        this.round.close();
    }
}

READY.then(() => {
    let match;
    self.onmessage = ({ data }) => {
        if (data.type === 'start') {
            match?.close();
            match = data.id ? new OnlineMatch(data) : new LocalMatch(data);
        } else if (match && data.epoch === match.epoch) {
            if (data.type === 'close') {
                match.close();
                match = null;
            } else match.receive(data);
        }
    };
    self.postMessage({ ready: true });
}).catch((error) =>
    setTimeout(() => {
        throw error;
    }, 0),
);
