import { DuelPerspective } from './duel-perspective.js';
import { DojangFrameCodec } from './frame-codec.js';
import { DojangInputMailbox } from './input-mailbox.js';
import { connectOneToOneMatch } from '../../sdk/transport.js';
import { bindSimulationPacketTransport } from '../../sdk/simulation-host.js';

// The ordered app channel carries votes. READY echoes the other player's
// vote number so a withdrawal crossing a READY cannot authorize a later vote.
const MODES = ['sparring', 'ring'];
const OFFER = 1,
    WITHDRAW = 2,
    READY = 3;

// A room outlives its rollback session. GameKit's carrier uses byte 5 to
// choose the channel and allows no extra bytes on a full snapshot chunk.
// Reuse the reserved 16-bit wire tag (zero on standalone createSession).
function roundTransport(carrier, round) {
    return {
        state: carrier.state,
        subscribeStatus: (fn) => carrier.subscribeStatus?.(fn),
        send(bytes) {
            if (!round) return carrier.send(bytes);
            const packet = bytes.slice();
            new DataView(packet.buffer).setUint16(6, round, true);
            return carrier.send(packet);
        },
        subscribe(fn) {
            return carrier.subscribe((bytes) => {
                if (bytes.length < 12 || new DataView(bytes.buffer, bytes.byteOffset).getUint16(6, true) !== round)
                    return;
                if (!round) return fn(bytes);
                const packet = bytes.slice();
                packet[6] = packet[7] = 0;
                fn(packet);
            });
        },
    };
}

const emptySeries = () => ({ player: 0, opponent: 0, draw: 0 });

// A mobile host may still be sending the link in a messenger when the
// peer arrives. Exchange readiness only once the game is in the foreground.
function waitForFriend(room, signal) {
    return new Promise((resolve, reject) => {
        const ready = Uint8Array.of(4),
            ack = Uint8Array.of(5);
        let peerReady = false,
            acknowledged = false;
        let timer, unsubscribe;
        function finish(error) {
            clearInterval(timer);
            unsubscribe?.();
            signal.removeEventListener('abort', abort);
            document.removeEventListener('visibilitychange', announce);
            if (error) reject(error);
            else resolve();
        }
        const abort = () => finish(new Error('Invitation closed'));
        function send(message) {
            if (document.hidden || signal.aborted) return false;
            try {
                return room.app.send(message) !== false;
            } catch (error) {
                finish(error);
                return false;
            }
        }
        function announce() {
            send(ready);
        }
        unsubscribe = room.app.subscribe((bytes) => {
            if (bytes.length !== 1 || signal.aborted || document.hidden) return;
            if (bytes[0] === 4) peerReady = send(ack);
            else if (bytes[0] === 5) acknowledged = true;
            if (peerReady && acknowledged) finish();
        });
        signal.addEventListener('abort', abort, { once: true });
        document.addEventListener('visibilitychange', announce);
        timer = setInterval(announce, 500);
        announce();
    });
}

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
    #mode = 'sparring';
    #guest = false;
    #matchId;
    #round = 0;
    #series = emptySeries();
    #vote = 0;
    #peerVote = 0;
    #requested = null;
    #offered = null;
    #prepared;
    #peerReady = false;
    #generation;
    #serial = 0;
    #mailbox;
    #request;
    #joiningFriend = false;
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
        return ['active', 'ended', 'restarting', 'left'].includes(this.#phase);
    }
    get pairing() {
        return this.#phase === 'pair';
    }
    get pending() {
        return !!this.#request;
    }
    get guest() {
        return this.#guest;
    }
    get mode() {
        return this.#mode;
    }
    get series() {
        return this.#series;
    }
    get requestedMode() {
        return this.#requested;
    }
    get offeredMode() {
        return this.#offered;
    }
    get alternateMode() {
        return this.#mode === 'ring' ? 'sparring' : 'ring';
    }
    get rematchState() {
        if (this.#phase === 'left') return 'left';
        if (this.#prepared || this.#phase === 'restarting') return 'starting';
        if (this.#requested && this.#offered) return 'conflict';
        if (this.#requested) return 'waiting';
        return this.#offered ? 'offered' : 'available';
    }
    async join(version, mode = 'sparring', invite = null) {
        if (!MODES.includes(mode)) throw new RangeError('Unknown online duel mode');
        this.leave();
        this.#mode = mode;
        this.#joiningFriend = !!invite;
        const request = (this.#request = new AbortController());
        if (invite) {
            const suspended = () => {
                if (this.#request === request && this.#joiningFriend) this.leave('idle', false);
            };
            if (invite.signal.aborted) return suspended();
            invite.signal.addEventListener('abort', suspended, { once: true });
        }
        this.#phase = 'search';
        this.#status('search');
        try {
            await this.#host.start();
            if (this.#request !== request) return;
            const { room, matchId } = invite
                ? invite.match
                : await this.#connect({
                      url: OnlineDuel.url,
                      gameCode: 'taekwondo',
                      mode,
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
            this.#matchId = matchId;
            this.#guest = room.role === 'join';
            this.#phase = 'pair';
            this.#status('pair');
            room.subscribe((e) => {
                if (this.#room === room && e.type === 'state' && ['failed', 'interrupted', 'closed'].includes(e.state))
                    this.#lost();
            });
            room.app.subscribe((bytes) => {
                if (this.#room === room) this.#message(bytes);
            });
            await room.opened;
            if (invite && this.#room === room) {
                this.#status('connected');
                this.#timer = setTimeout(this.#lost, 10000);
                await waitForFriend(room, request.signal);
                if (this.#room !== room) return;
                if (document.hidden || invite.signal.aborted || Date.now() >= invite.expiresAt)
                    return this.leave('retry-invite', false);
            }
            if (this.#room === room) this.#begin(this.#prepare(0));
        } catch (error) {
            if (this.#request === request) {
                if (this.#joiningFriend && this.#host.mode) return this.leave('retry-invite', false);
                console.error(error);
                this.leave('failed');
            }
        }
    }
    #lost = (error) => {
        if (!this.#room) return;
        if (this.#joiningFriend) return this.leave('retry-invite', false);
        if (error instanceof Error) console.error(error);
        if (!['ended', 'restarting'].includes(this.#phase)) return this.leave('disconnected');
        this.#phase = 'left';
        this.#disconnect();
        this.#status('rematch');
    };
    #signal(code, vote, mode) {
        const bytes = new Uint8Array(8);
        bytes[7] = MODES.indexOf(mode);
        const view = new DataView(bytes.buffer);
        bytes[0] = code;
        view.setUint16(1, this.#round);
        view.setUint32(3, vote);
        try {
            if (this.#room.app.send(bytes) !== false) return true;
        } catch (error) {
            this.#lost(error);
            return false;
        }
        this.#lost();
        return false;
    }
    rematch(mode = this.#mode) {
        if (this.#phase !== 'ended' || this.#prepared || !MODES.includes(mode)) return false;
        // An alternate proposal replaces our previous vote. Send its withdrawal
        // first so even crossing invitations cannot count as agreement.
        const previous = this.#requested;
        if (previous) {
            this.#requested = null;
            if (!this.#signal(WITHDRAW, ++this.#vote, previous)) return false;
        }
        if (previous !== mode) {
            this.#requested = mode;
            if (!this.#signal(OFFER, ++this.#vote, mode)) return false;
        }
        this.#checkVotes();
        return true;
    }
    #message(bytes) {
        if (bytes.length === 1 && bytes[0] === 0)
            return this.#joiningFriend ? this.leave('cancelled-invite', false) : this.#lost();
        if (bytes.length !== 8) return;
        const mode = MODES[bytes[7]];
        if (!mode) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset);
        if (view.getUint16(1) !== this.#round) return;
        const vote = view.getUint32(3);
        if (bytes[0] === READY) {
            if (vote !== this.#vote || mode !== this.#requested || mode !== this.#offered) return;
            if (this.#prepared) this.#begin(this.#prepared);
            else this.#peerReady = true;
            return;
        }
        if (vote !== this.#peerVote + 1 || bytes[0] !== (vote % 2 ? OFFER : WITHDRAW)) return;
        if (bytes[0] === WITHDRAW && mode !== this.#offered) return;
        this.#offered = bytes[0] === OFFER ? mode : null;
        this.#peerVote = vote;
        this.#peerReady = false;
        if (this.#phase === 'ended') this.#checkVotes();
    }
    #checkVotes() {
        const agreed = this.#requested && this.#requested === this.#offered;
        if (this.#prepared && !agreed) {
            this.#prepared.link.close();
            this.#prepared = null;
            clearTimeout(this.#timer);
        }
        if (!this.#prepared && agreed) {
            this.#prepared = this.#prepare(this.#round + 1, this.#requested);
            this.#timer = setTimeout(this.#lost, 20000);
            if (!this.#signal(READY, this.#peerVote, this.#requested)) return;
            if (this.#peerReady && this.#prepared) this.#begin(this.#prepared);
        }
        this.#status('rematch');
    }
    #prepare(round, mode = this.#mode) {
        const id = round ? this.#matchId + ':' + round : this.#matchId;
        const generation = id + ':' + ++this.#serial;
        // Data and app channels race. Subscribe before READY and hold the
        // bridge's credit-bounded ingress until both sides have acknowledged.
        const pending = [];
        const link = bindSimulationPacketTransport({
            id: generation,
            transport: roundTransport(this.#room.transport, round),
            post: (message) => (this.#generation === generation ? this.#host.send(message) : pending.push(message)),
            onError: this.#lost,
        });
        return { id, generation, link, pending, round, mode };
    }
    #begin({ id, generation, link, pending, round, mode }) {
        this.#prepared = null;
        this.#closeRound();
        if (round) this.#phase = 'restarting';
        this.#round = round;
        this.#mode = mode;
        this.#vote = this.#peerVote = 0;
        this.#requested = this.#offered = null;
        this.#peerReady = false;
        this.#generation = generation;
        this.#link = link;
        if (
            !this.#host.send({
                type: 'online-start',
                mode: this.#mode,
                id,
                connectionId: generation,
                seat: this.guest ? 'b' : 'a',
            })
        ) {
            this.#lost(new Error('Simulation host unavailable'));
            return;
        }
        this.#mailbox = new DojangInputMailbox((command) =>
            this.#host.send({ type: 'online-input', generation, command }),
        );
        this.#timer = setTimeout(this.#lost, 20000);
        for (const message of pending) {
            if (!this.#host.send(message)) return this.#lost();
        }
        pending.length = 0;
    }
    // Confirmations and rendered poses may deliver the same terminal match.
    // Only the first transition out of the active round counts, in local seat order.
    #recordResult(match) {
        if (this.#phase !== 'active' || match.phase !== 'result') return;
        this.#phase = 'ended';
        const winner = match.winner;
        if (winner === 'player' || winner === 'opponent' || winner === 'draw') {
            this.#series = { ...this.#series, [winner]: this.#series[winner] + 1 };
        }
    }
    event(event) {
        if (this.#link?.receive(event)) return;
        if (!this.#generation || event.generation !== this.#generation) return;
        if (event.type === 'input-ack') this.#mailbox?.ack(event.lane, performance.now());
        if (event.type === 'duel-confirmed' && event.confirmed > this.#confirmed) {
            this.#critical = this.#phase === 'active' ? DojangFrameCodec.scoreOnly(event) : event;
            if (this.#phase === 'active') {
                this.#confirmed = event.confirmed;
                const stable = DuelPerspective.confirmed(event.stable, this.guest);
                this.#recordResult(stable.match);
                this.#confirm(stable, event.confirmed);
            }
        }
        if (event.type === 'duel-error') {
            this.#lost(event.error);
        }
    }
    frame(frame, generation) {
        if (!this.#generation || generation !== this.#generation) return;
        if (this.#phase === 'pair' || this.#phase === 'restarting') {
            this.#joiningFriend = false;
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
        } else if (this.#critical?.stable.match?.replay && frame.match?.phase === 'result') {
            // The result arrived during warm-up, before the first live pose.
            frame = { ...frame, match: this.#critical.stable.match };
        }
        if (this.#critical?.stable.match?.replay) this.#critical = DojangFrameCodec.scoreOnly(this.#critical);
        this.#confirmed = Math.max(this.#confirmed, frame.net.confirmed);
        const view = DuelPerspective.view(frame, this.guest);
        this.#recordResult(view.match);
        this.#receive(view);
    }
    takePresentationYield() {
        return this.#mailbox?.takePresentationYield() ?? false;
    }
    sendInput(command) {
        if (this.#phase !== 'active') return false;
        this.#mailbox.accept(DuelPerspective.command(command, this.guest), performance.now());
        return true;
    }
    #closeRound() {
        clearTimeout(this.#timer);
        const generation = this.#generation;
        this.#critical = null;
        this.#confirmed = -1;
        this.#generation = null;
        this.#link?.close();
        this.#link = null;
        if (generation) this.#host.send({ type: 'online-close', generation });
        this.#mailbox = null;
    }
    #disconnect(notify = true) {
        this.#requested = this.#offered = null;
        const room = this.#room;
        this.#room = null;
        this.#prepared?.link.close();
        this.#prepared = null;
        this.#closeRound();
        if (room) {
            try {
                if (notify) room.app.send(Uint8Array.of(0));
            } catch {
                /* channel already closed */
            }
            room.close();
        }
    }
    leave(status = 'idle', notify = true) {
        const request = this.#request;
        this.#request = null;
        this.#joiningFriend = false;
        this.#phase = 'idle';
        this.#series = emptySeries();
        this.#round = this.#vote = this.#peerVote = 0;
        this.#peerReady = false;
        this.#guest = false;
        this.#disconnect(notify);
        request?.abort();
        this.#status(status);
    }
}
