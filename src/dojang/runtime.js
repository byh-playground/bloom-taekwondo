import { READY } from '../rig.js';
import { DojangFrameCodec } from './frame-codec.js';
import { LocalAuthority } from './local-authority.js';
import { OnlineAuthority } from './online-authority.js';

// Module preparation is shared across SAB, Transferable and inline execution.
await READY;

class DojangRuntime {
    #io;
    #authority = { kind: 'idle' };
    #context;
    #sequence = 0;
    #pending;
    #retry;
    constructor(io) {
        this.#io = io;
    }
    #publish(frame, context) {
        const key = context.type === 'local' ? 'local:' + context.epoch : 'online:' + context.generation;
        if (key !== this.#context) {
            this.#context = key;
            this.#io.emitFrameBoundary({ type: 'pose-generation', context });
        }
        const sequence = ++this.#sequence;
        const published = this.#io.publish((bytes) => DojangFrameCodec.write(bytes, sequence, frame));
        if (published)
            this.#io.emit({ type: 'pose-published', sequence, context, metadata: DojangFrameCodec.metadata(frame) });
        return published;
    }
    #localFrame(frame, context) {
        if (this.#publish(frame, context)) {
            this.#pending = null;
            return;
        }
        this.#pending = { frame, context };
        this.#retry = setTimeout(() => {
            this.#retry = null;
            if (this.#pending) this.#localFrame(this.#pending.frame, this.#pending.context);
        }, 8);
    }
    #disposeAuthority() {
        clearTimeout(this.#retry);
        this.#retry = this.#pending = null;
        this.#authority.owner?.close();
        this.#authority = { kind: 'idle' };
    }
    #enterOnline(message) {
        this.#disposeAuthority();
        const generation = message.connectionId;
        const owner = new OnlineAuthority({
            ...message,
            publish: (frame) => this.#publish(frame, { type: 'online', generation }),
            event: (event) => this.#io.emit({ ...event, generation }),
        });
        this.#authority = { kind: 'online', owner, generation };
    }
    command(message) {
        const current = this.#authority;
        if (current.kind === 'online' && current.owner.receive(message)) return;
        if (message.type === 'online-start') {
            this.#enterOnline(message);
        } else if (current.kind === 'online' && message.generation === current.generation) {
            if (message.type === 'online-close') this.#disposeAuthority();
            else if (message.type === 'online-input') current.owner.input(message.command);
        } else if (message.type === 'local-frame' && current.kind !== 'online') {
            if (this.#pending) throw new Error('Previous local pose not consumed');
            if (current.kind === 'idle') this.#authority = { kind: 'local', owner: new LocalAuthority() };
            this.#localFrame(this.#authority.owner.advance(message.command), { type: 'local', epoch: message.epoch });
        }
    }
    close() {
        this.#disposeAuthority();
    }
}
export function createSimulationRuntime(io) {
    return new DojangRuntime(io);
}
