import { DuelMailbox } from './duel-mailbox.js';
import { connectOneToOneMatch } from '../../sdk/transport.js';
export class OnlineDuel {
    static url = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
    #status;
    #start;
    #receive;
    #room;
    #worker;
    #mailbox;
    #request;
    #timer;
    #active = false;
    #ended = false;
    constructor(status, start, receive) {
        this.#status = status;
        this.#start = start;
        this.#receive = receive;
    }
    get active() {
        return this.#active;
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
        this.#status('search');
        try {
            const source =
                globalThis.__duelSource ??
                (globalThis.__lazyDuelSource ? (await import('./duel-source.js')).default : null);
            if (this.#request !== request) return;
            const { room, matchId } = await connectOneToOneMatch({
                url: OnlineDuel.url,
                gameCode: 'taekwondo',
                mode: 'sparring',
                version,
                signal: request.signal,
                onQueued: () => this.#status('waiting'),
            });
            if (this.#request !== request) {
                room.close();
                return;
            }
            this.#room = room;
            this.#status('pair');
            const lost = () => {
                if (this.#room === room && !this.#ended) this.leave('disconnected');
            };
            room.subscribe((e) => {
                if (e.type === 'state' && ['failed', 'interrupted', 'closed'].includes(e.state)) lost();
            });
            room.app.subscribe((b) => {
                if (b.length === 1 && b[0] === 0) lost();
            });
            await room.opened;
            if (this.#room !== room) return;
            const src = source,
                url = src
                    ? URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
                    : './src/dojang/duel-worker.js';
            const worker = (this.#worker = new Worker(url, { type: src ? 'classic' : 'module' }));
            if (src) URL.revokeObjectURL(url);
            worker.onerror = lost;
            this.#mailbox = new DuelMailbox((command) => worker.postMessage({ command }));
            let booted = false;
            const pending = [];
            room.transport.subscribe((bytes) => {
                if (this.#room !== room) return;
                if (booted) {
                    worker.postMessage({ packet: bytes });
                    return;
                }
                if (pending.length >= 16) {
                    lost();
                    return;
                }
                pending.push(bytes.slice());
            });
            worker.onmessage = ({ data }) => {
                if (this.#room !== room) return;
                if (data.inputAck) {
                    this.#mailbox.ack(performance.now());
                    return;
                }
                if (data.error) {
                    lost();
                    return;
                }
                if (data.booted) {
                    booted = true;
                    for (const packet of pending) worker.postMessage({ packet });
                    pending.length = 0;
                    return;
                }
                if (data.packet) {
                    try {
                        if (!room.transport.send(data.packet)) lost();
                    } catch {
                        lost();
                    }
                    return;
                }
                if (data.ready && !this.#active) {
                    this.#active = true;
                    clearTimeout(this.#timer);
                    this.#start();
                    return;
                }
                if (data.frame && this.#active) {
                    this.#ended ||= data.frame.match.phase === 'result';
                    this.#receive(this.guest ? OnlineDuel.redView(data.frame) : data.frame);
                }
            };
            worker.postMessage({ start: { id: matchId, seat: this.guest ? 'b' : 'a' } });
            this.#timer = setTimeout(lost, 20000);
        } catch {
            if (this.#request === request) this.leave('failed');
        }
    }
    sendInput(command) {
        if (!this.#active || this.#ended) return false;
        this.#mailbox.accept(command, performance.now());
        return true;
    }
    static redView(f) {
        const { opponent, match, net, ...blue } = f;
        return {
            ...opponent,
            opponent: blue,
            redSeat: true,
            net,
            targetPoise: blue.poise,
            match: {
                ...match,
                playerHealth: match.opponentHealth,
                opponentHealth: match.playerHealth,
                winner: match.winner === 'player' ? 'opponent' : match.winner === 'opponent' ? 'player' : match.winner,
            },
        };
    }
    leave(status = 'idle') {
        const room = this.#room,
            request = this.#request;
        this.#room = this.#request = null;
        clearTimeout(this.#timer);
        this.#worker?.terminate();
        this.#worker = null;
        this.#mailbox = null;
        this.#active = this.#ended = false;
        if (room) {
            try {
                room.app.send(Uint8Array.of(0));
            } catch {
                /* channel is already closed */
            }
            room.close();
        }
        request?.abort();
        this.#status(status);
    }
}
