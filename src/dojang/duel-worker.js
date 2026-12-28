import { READY } from '../rig.js';
import { PhysicalDuelSession } from './duel-rollback.js';
class DuelWorker {
    #duel;
    #listener;
    #next = 0;
    #last = -1;
    #timer;
    #ready = false;
    #end = false;
    async start({ id, seat }) {
        await READY;
        this.#duel = new PhysicalDuelSession({
            id,
            seat,
            clock: () => performance.now(),
            transport: {
                send: (bytes) => {
                    const copy = bytes.slice();
                    self.postMessage({ packet: copy }, [copy.buffer]);
                    return true;
                },
                subscribe: (f) => {
                    this.#listener = f;
                    return () => {
                        this.#listener = null;
                    };
                },
            },
            onEvent: (e) => {
                if (e.type === 'desync' || e.type === 'history-exhausted') this.fail(e.type);
            },
        });
        this.#next = performance.now();
        this.#timer = setInterval(() => {
            try {
                this.tick();
            } catch (e) {
                this.fail(String(e));
            }
        }, 8);
        self.postMessage({ booted: true });
    }
    fail(e) {
        clearInterval(this.#timer);
        self.postMessage({ error: String(e) });
    }
    receive(bytes) {
        this.#listener?.(bytes);
    }
    input(command) {
        const now = performance.now();
        const transportAge = Math.max(0, performance.timeOrigin + now - command.sentAtMs) / 1000;
        if (command.attack) command.attack.age += transportAge;
        if (command.jump) command.jumpAge = (command.jumpAge ?? 0) + transportAge;
        this.#duel?.input(command, now);
        self.postMessage({ inputAck: command.lane });
    }
    tick() {
        const d = this.#duel,
            s = d.session,
            now = performance.now();
        d.poll();
        if (s.failure || ['failed', 'disconnected', 'interrupted'].includes(s.status)) {
            this.fail(s.status);
            return;
        }
        if (!s.ready) {
            this.#next = now;
            return;
        }
        if (!this.#ready) {
            self.postMessage({ ready: true });
            this.#ready = true;
        }
        if (!this.#end && this.#next <= now) {
            this.#next = Math.max(now - 50, this.#next) + 50;
            d.advance(now);
        }
        const f = d.adapter.frame,
            done = d.resultConfirmed;
        if (s.tick === this.#last && !done) return;
        if (this.#end) return;
        if (f.match.phase === 'result' && !done) return;
        // HUD and impact cues are committed at the confirmed boundary, pose responds locally.
        const stable = d.adapter.confirmedView(s.confirmedBoundary);
        if (!stable) return;
        const decorate = (body, hud) => ({ ...body, last: hud.last, hits: hud.hits, poise: hud.poise });
        const view = {
            ...decorate(f, stable),
            opponent: decorate(f.opponent, stable.opponent),
            match: stable.match,
            targetPoise: stable.opponent.poise,
            net: { tick: s.tick, confirmed: s.confirmedBoundary, rollbacks: s.metrics.rollbacks },
        };
        this.#last = s.tick;
        this.#end = done;
        self.postMessage({ frame: view });
    }
}
const owner = new DuelWorker();
self.onmessage = ({ data }) => {
    try {
        if (data.start) owner.start(data.start).catch((e) => owner.fail(e));
        else if (data.packet) owner.receive(data.packet);
        else if (data.command) owner.input(data.command);
    } catch (e) {
        owner.fail(e);
    }
};
