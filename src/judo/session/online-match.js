import { createDeadlineScheduler } from '../../../sdk/simloop.js';
import { createSimulationPacketTransport } from '../../../sdk/simulation-host.js';
import { duelProfile } from '../../shared/duel-profile.js';
import { JudoSession } from './rollback.js';

export class OnlineMatch {
    published = -1;
    confirmed = -1;
    constructor({ id, value, epoch }) {
        this.epoch = epoch;
        this.peer = createSimulationPacketTransport({ id, post: (packet) => self.postMessage({ epoch, packet }) });
        this.duel = new JudoSession({
            seat: value === 'guest' ? 'b' : 'a',
            id,
            transport: this.peer,
            clock: () => performance.now(),
            onEvent: (e) => {
                if (['desync', 'history-exhausted', 'protocol-error', 'transport-error'].includes(e.type))
                    this.error = e.type;
            },
        });
        this.next = performance.now();
        // Poll packets independently of the 50 ms simulation deadline.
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
    receive({ type, value }) {
        if (this.closed) return;
        if (type === 'packet') {
            try {
                this.peer.receive(value);
            } catch (error) {
                console.error(error);
                return this.fail();
            }
            // The room owner closes this bridge on rematch or exit.
            if (this.peer.state === 'closed') this.close();
            else if (this.peer.state === 'failed') this.fail();
        } else if (type === 'input' && !this.ended) this.duel.input(value);
    }
    tick(now) {
        const { session: s, adapter: a } = this.duel;
        s.poll();
        if (this.error || s.failure || ['failed', 'disconnected'].includes(s.status)) return this.fail();
        if (!s.ready) {
            this.next = now;
            return;
        }
        // Remain available to confirm the remote peer's final inputs.
        if (this.ended) return;
        if (now >= this.next) {
            const ms = 1000 / duelProfile.tickRate;
            this.next = Math.max(now - ms, this.next) + ms;
            this.duel.advance();
        }
        const boundary = s.confirmedBoundary;
        if (this.published === s.tick && this.confirmed === boundary) return;
        const stable = a.rows.get(boundary);
        if (!stable) return;
        this.published = s.tick;
        this.confirmed = boundary;
        const done = this.duel.resultConfirmed;
        const live = done ? a.rows.get(a.end) : a.frame;
        // Rollback can retract a throw. Only confirmed landing events, score
        // and outcomes may reach the HUD and audio.
        const local = {
            ...live,
            player: { ...live.player, falls: stable.player.falls },
            opponent: { ...live.opponent, falls: stable.opponent.falls },
            ippons: stable.ippons,
            opponentIppons: stable.opponentIppons,
            landingImpulse: stable.landingImpulse,
            score: stable.score,
            result: stable.result,
            seconds: stable.seconds,
            ended: done,
            net: { tick: s.tick, confirmed: boundary, rollbacks: s.metrics.rollbacks },
        };
        self.postMessage({ epoch: this.epoch, local });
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
