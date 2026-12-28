import { DuelPerspective } from './duel-perspective.js';
import { DojangInputMailbox } from './input-mailbox.js';
import { connectOneToOneMatch } from '../../sdk/transport.js';
import { bindSimulationPacketTransport } from '../../sdk/simulation-host.js';

export class OnlineDuel {
    static url = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
    #status;
    #connect;
    #start;
    #receive;
    #host;
    #confirm;
    #critical;
    #confirmed = -1;
    #room;
    #link;
    #generation;
    #serial = 0;
    #mailbox;
    #request;
    #timer;
    #phase = 'idle';
    constructor(status, start, receive, host, connect = connectOneToOneMatch, confirm = () => {}) {
        this.#host = host;
        this.#confirm = confirm;
        this.#connect = connect;
        this.#status = status;
        this.#start = start;
        this.#receive = receive;
    }
    get active() {
        return this.#phase === 'active' || this.#phase === 'ended';
    }
    get pairing() {
        return this.#phase === 'pair';
    }
    get pending() {
        return !!this.#request;
    }
    get guest() {
        return this.#room?.role === 'join';
    }
    async join(version) {
        this.leave();
        const request = (this.#request = new AbortController());
        this.#phase = 'search';
        this.#status('search');
        try {
            await this.#host.start();
            if (this.#request !== request) return;
            const { room, matchId } = await this.#connect({
                url: OnlineDuel.url,
                gameCode: 'taekwondo',
                mode: 'sparring',
                version,
                signal: request.signal,
                onQueued: () => {
                    if (this.#request !== request) return;
                    this.#phase = 'waiting';
                    this.#status('waiting');
                },
            });
            if (this.#request !== request) {
                room.close();
                return;
            }
            this.#room = room;
            this.#phase = 'pair';
            this.#status('pair');
            const lost = (error) => {
                if (this.#room !== room || this.#phase === 'ended') return;
                if (error instanceof Error) console.error(error);
                this.leave('disconnected');
            };
            room.subscribe((e) => {
                if (e.type === 'state' && ['failed', 'interrupted', 'closed'].includes(e.state)) lost();
            });
            room.app.subscribe((b) => {
                if (b.length === 1 && b[0] === 0) lost();
            });
            await room.opened;
            if (this.#room !== room) return;
            const generation = (this.#generation = matchId + ':' + ++this.#serial);
            if (
                !this.#host.send({
                    type: 'online-start',
                    id: matchId,
                    connectionId: generation,
                    seat: this.guest ? 'b' : 'a',
                })
            ) {
                lost(new Error('Simulation host unavailable'));
                return;
            }
            this.#mailbox = new DojangInputMailbox((command) =>
                this.#host.send({ type: 'online-input', generation, command }),
            );
            this.#link = bindSimulationPacketTransport({
                id: generation,
                transport: room.transport,
                post: (message) => this.#host.send(message),
                onError: lost,
            });
            this.#timer = setTimeout(lost, 20000);
        } catch (error) {
            if (this.#request === request) {
                console.error(error);
                this.leave('failed');
            }
        }
    }
    event(event) {
        if (this.#link?.receive(event)) return;
        if (!this.#generation || event.generation !== this.#generation) return;
        if (event.type === 'input-ack') this.#mailbox?.ack(event.lane, performance.now());
        if (event.type === 'duel-confirmed' && event.confirmed > this.#confirmed) {
            this.#critical = event;
            if (this.active) {
                this.#confirmed = event.confirmed;
                if (event.stable.match.phase === 'result') this.#phase = 'ended';
                this.#confirm(DuelPerspective.confirmed(event.stable, this.guest), event.confirmed);
            }
        }
        if (event.type === 'duel-error') {
            console.error(event.error);
            this.leave('disconnected');
        }
    }
    frame(frame, generation) {
        if (!this.#generation || generation !== this.#generation) return;
        if (this.#phase === 'pair') {
            this.#phase = 'active';
            clearTimeout(this.#timer);
            this.#start();
        }
        if (!this.active) return;
        if (this.#critical && this.#critical.confirmed > frame.net.confirmed) {
            const { stable, confirmed } = this.#critical;
            const { opponent, match, ...own } = stable;
            frame = {
                ...frame,
                ...own,
                opponent: { ...frame.opponent, ...opponent },
                match,
                targetPoise: opponent.poise,
                net: { ...frame.net, confirmed },
            };
        }
        this.#confirmed = Math.max(this.#confirmed, frame.net.confirmed);
        if (frame.match.phase === 'result') this.#phase = 'ended';
        this.#receive(DuelPerspective.view(frame, this.guest));
    }
    takePresentationYield() {
        return this.#mailbox?.takePresentationYield() ?? false;
    }
    sendInput(command) {
        if (this.#phase !== 'active') return false;
        this.#mailbox.accept(DuelPerspective.command(command, this.guest), performance.now());
        return true;
    }
    leave(status = 'idle') {
        const room = this.#room,
            request = this.#request,
            generation = this.#generation;
        this.#room = this.#request = this.#generation = null;
        clearTimeout(this.#timer);
        this.#phase = 'idle';
        this.#critical = null;
        this.#confirmed = -1;
        this.#link?.close();
        this.#link = null;
        if (generation) this.#host.send({ type: 'online-close', generation });
        this.#mailbox = null;
        if (room) {
            try {
                room.app.send(Uint8Array.of(0));
            } catch {
                /* channel already closed */
            }
            room.close();
        }
        request?.abort();
        this.#status(status);
    }
}
