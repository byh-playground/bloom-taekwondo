import { DojangFrameCodec } from './frame-codec.js';
import { DojangInputMailbox } from './input-mailbox.js';

// Window-side local scene lifecycle. No display ACK controls its simulation.
export class LocalDojang {
    #host;
    #receive;
    #confirm;
    #error;
    #epoch = -1;
    #revision = 0;
    #generation = 0;
    #presented = false;
    #phase = 'idle';
    #mailbox;
    #critical;
    constructor(host, receive, confirm, error) {
        this.#host = host;
        this.#receive = receive;
        this.#confirm = confirm;
        this.#error = error;
    }
    get active() {
        return this.#phase === 'active';
    }
    get epoch() {
        return this.#phase === 'idle' ? -1 : this.#epoch;
    }
    #renewMailbox() {
        const epoch = this.#epoch,
            revision = this.#revision;
        this.#mailbox = new DojangInputMailbox((command) =>
            this.#host.send({ type: 'local-input', epoch, revision, command }),
        );
    }
    start(mode, epoch, paused = false, tourStage, best) {
        this.#epoch = epoch;
        this.#critical = null;
        this.#revision++;
        this.#generation = this.#revision;
        this.#presented = false;
        this.#phase = paused ? 'paused' : 'loading';
        this.#renewMailbox();
        if (!this.#host.send({ type: 'local-start', mode, epoch, revision: this.#revision, paused, tourStage, best })) {
            this.#phase = 'idle';
            return false;
        }
        return true;
    }
    pause(paused) {
        if (this.#phase === 'idle' || this.#phase === 'ended') return;
        this.#phase = paused ? 'paused' : this.#presented ? 'active' : 'loading';
        this.#revision++;
        this.#renewMailbox();
        this.#host.send({ type: 'local-pause', epoch: this.#epoch, revision: this.#revision, paused });
    }
    frame(frame, context) {
        if (context.epoch !== this.#epoch || context.generation !== this.#generation || this.#phase === 'idle') return;
        const first = !this.#presented;
        this.#presented = true;
        if (this.#phase === 'loading') this.#phase = 'active';
        if ((frame.match?.phase === 'result' && frame.poseGeneration === undefined) || frame.boards?.arcade?.ended)
            this.#phase = 'ended';
        if (this.#critical?.presentationMs > frame.presentationMs) {
            const { opponent, ...stable } = this.#critical.stable;
            frame = { ...frame, ...stable, ...(opponent ? { opponent: { ...frame.opponent, ...opponent } } : {}) };
        }
        this.#receive(frame);
        // receive synchronously presents the first coherent pose. The same
        // ordered host port admits before any subsequent genuine user edge.
        if (
            first &&
            context.epoch === this.#epoch &&
            context.generation === this.#generation &&
            this.#phase !== 'idle'
        ) {
            if (!this.#host.send({ type: 'local-admit', epoch: context.epoch, generation: context.generation }))
                this.#error(new Error('Local simulation admission failed'));
        }
    }
    event(event) {
        if (event.epoch !== this.#epoch || event.generation !== this.#generation || this.#phase === 'idle')
            return false;
        if (event.type === 'local-ack') {
            if (event.revision === this.#revision) this.#mailbox?.ack(event.lane, performance.now());
        } else if (event.type === 'local-confirmed') {
            this.#critical = DojangFrameCodec.scoreOnly(event);
            if (event.stable.match?.phase === 'result' || event.stable.boards?.arcade?.ended) this.#phase = 'ended';
            this.#confirm(event.stable);
        } else if (event.type === 'local-error') this.#error(event.error);
        else return false;
        return true;
    }
    takePresentationYield() {
        return this.#mailbox?.takePresentationYield() ?? false;
    }
    sendInput(command) {
        if (!this.active) return false;
        this.#mailbox.accept(command, performance.now());
        return true;
    }
    close() {
        if (this.#phase === 'idle') return;
        this.#host.send({ type: 'local-close', epoch: this.#epoch });
        this.#phase = 'idle';
        this.#mailbox = null;
        this.#critical = null;
    }
}
