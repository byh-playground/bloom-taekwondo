import { createSimulationPacketTransport } from '../../sdk/simulation-host.js';
import { createDeadlineScheduler } from '../../sdk/simloop.js';
import { PhysicalDuelSession } from './duel-rollback.js';
import { DuelClock } from '../shared/duel-profile.js';
import { InputTiming } from './input-timing.js';

export class OnlineAuthority {
    #duel;
    #peer;
    #publish;
    #event;
    #clock = new DuelClock();
    #last = -1;
    #critical = null;
    #confirmedThrough = 0;
    #scheduler;
    #ended = false;
    #closed = false;
    constructor({ id, seat, connectionId, channel, publish, event, mode = 'sparring' }) {
        this.#event = event;
        this.#publish = publish;
        this.#peer = createSimulationPacketTransport({ id: connectionId, post: event, channel });
        this.#duel = new PhysicalDuelSession({
            id,
            seat,
            mode,
            clock: () => performance.now(),
            transport: this.#peer,
            onEvent: (e) => {
                if (e.type === 'desync' || e.type === 'history-exhausted') this.fail(new Error(e.type));
            },
        });
        this.#clock.reset(performance.now());
        this.#scheduler = createDeadlineScheduler({
            getIntervalMs: () => 8,
            maxBacklogTicks: 1,
            pulse: (now) => {
                try {
                    this.tick(now);
                } catch (error) {
                    this.fail(error);
                }
            },
        });
        this.#scheduler.start();
    }
    receive(message) {
        return this.#peer.receive(message);
    }
    input(command) {
        if (this.#closed) return;
        const now = performance.now();
        if (command.attack || command.jump) this.#clock.pending = true;
        this.#duel.input(InputTiming.arrive(command, performance.timeOrigin + now), now);
        this.#event({ type: 'input-ack', lane: command.lane });
        if (this.#clock.pending && !this.#ended) this.tick(now);
    }
    fail(error) {
        if (this.#closed) return;
        this.#event({ type: 'duel-error', error });
        this.close();
    }
    static #decorate(body, hud) {
        return {
            ...body,
            predictedId: body.last?.id ?? 0,
            last: hud.last,
            hits: hud.hits,
            poise: hud.poise,
            stamina: hud.stamina,
            exhausted: hud.exhausted,
            chain: hud.chain,
        };
    }
    tick(now) {
        if (this.#closed) return;
        const d = this.#duel,
            s = d.session;
        d.poll();
        // A brief interruption clears session.ready. Keep polling heartbeats
        // and resume on fresh packets, or exit on the SDK's disconnect timeout.
        if (s.failure || ['failed', 'disconnected'].includes(s.status)) {
            this.fail(new Error(s.status));
            return;
        }
        if (!s.ready) {
            this.#clock.reset(now);
            return;
        }
        if (!this.#ended) this.#clock.update(now, () => d.advance(now));
        const f = d.adapter.frame,
            done = d.resultConfirmed;
        const stable = d.adapter.confirmedView(s.confirmedBoundary);
        if (!stable) return;
        // A burst of packets may confirm the entire trip from the warning
        // zone to the drop at once. Preserve each distinct transition in order.
        if (s.confirmedBoundary > this.#confirmedThrough) {
            for (let tick = this.#confirmedThrough + 1; tick < s.confirmedBoundary; tick++) {
                const prior = d.adapter.confirmedView(tick);
                if (prior && (stable.match.ring || prior.contactPose)) this.#confirmed(prior, tick);
            }
            this.#confirmed(stable, s.confirmedBoundary);
            this.#confirmedThrough = s.confirmedBoundary;
        }
        if (this.#ended || (s.tick === this.#last && !done) || (f.match.phase === 'result' && !done)) return;
        const frame = {
            ...OnlineAuthority.#decorate(f, stable),
            opponent: OnlineAuthority.#decorate(f.opponent, stable.opponent),
            match: stable.match,
            targetPoise: stable.opponent.poise,
            net: {
                tick: s.tick,
                confirmed: s.confirmedBoundary,
                rollbacks: s.metrics.rollbacks,
                direct: this.#peer.direct,
            },
        };
        if (this.#publish(frame)) {
            this.#last = s.tick;
            this.#ended = done;
        }
    }
    #confirmed(stable, confirmed) {
        const { match, last, hits, poise, opponent } = stable;
        // Health, contact and terminal transitions use the reliable event lane.
        // They cannot disappear merely because all display slots are occupied.
        const key = JSON.stringify([
            match.phase,
            match.playerHealth,
            match.opponentHealth,
            match.winner,
            match.ring,
            last?.id,
            last?.hit,
            hits,
            poise.broken,
            opponent.last?.id,
            opponent.last?.hit,
            opponent.hits,
            opponent.poise.broken,
        ]);
        if (key === this.#critical) return;
        this.#critical = key;
        const replay = match.phase === 'result' && this.#duel.adapter.takeReplay(match);
        if (replay) stable = { ...stable, match: { ...match, replay } };
        this.#event({ type: 'duel-confirmed', confirmed, stable });
    }
    close() {
        if (this.#closed) return;
        this.#closed = true;
        this.#scheduler.stop();
        this.#duel.close();
        this.#peer.close();
    }
}
