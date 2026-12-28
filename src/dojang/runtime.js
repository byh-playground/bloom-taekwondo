import { READY } from '../rig.js';
import { DojangFrameCodec } from './frame-codec.js';
import { LocalAuthority } from './local-authority.js';
import { OnlineAuthority } from './online-authority.js';

await READY;

class DojangRuntime {
    #io;
    #authority = { kind: 'idle' };
    #context;
    #sequence = 0;
    #demoIndex = 0;
    constructor(io) {
        this.#io = io;
    }
    #publish(frame, context) {
        const key =
            context.type === 'local'
                ? 'local:' + context.epoch + ':' + context.generation
                : 'online:' + context.generation;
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
    #disposeAuthority() {
        this.#authority.owner?.close();
        this.#authority = { kind: 'idle' };
    }
    #enterOnline(message) {
        this.#disposeAuthority();
        this.#demoIndex = 0;
        const generation = message.connectionId;
        const owner = new OnlineAuthority({
            ...message,
            publish: (frame) => this.#publish(frame, { type: 'online', generation }),
            event: (event) => this.#io.emit({ ...event, generation }),
        });
        this.#authority = { kind: 'online', owner, generation };
    }
    #enterLocal(message) {
        this.#disposeAuthority();
        const { epoch, revision } = message;
        const generation = revision;
        const owner = new LocalAuthority({
            ...message,
            nextDemo: () => this.#demoIndex++,
            publish: (frame) => this.#publish(frame, { type: 'local', epoch, generation }),
            event: (event) => this.#io.emit({ ...event, epoch, generation }),
        });
        this.#authority = { kind: 'local', owner, epoch, revision, generation };
    }
    command(message) {
        const current = this.#authority;
        if (current.kind === 'online' && current.owner.receive(message)) return;
        if (message.type === 'online-start') {
            this.#enterOnline(message);
        } else if (current.kind === 'online' && message.generation === current.generation) {
            if (message.type === 'online-close') this.#disposeAuthority();
            else if (message.type === 'online-input') current.owner.input(message.command);
        } else if (message.type === 'local-start' && current.kind !== 'online') {
            this.#enterLocal(message);
        } else if (current.kind === 'local' && message.epoch === current.epoch) {
            if (message.type === 'local-close') this.#disposeAuthority();
            else if (message.type === 'local-admit' && message.generation === current.generation) current.owner.admit();
            else if (message.type === 'local-pause' && message.revision > current.revision) {
                current.revision = message.revision;
                current.owner.pause(message.paused);
            } else if (message.type === 'local-input') {
                if (message.revision === current.revision) current.owner.input(message.command);
                this.#io.emit({
                    type: 'local-ack',
                    epoch: current.epoch,
                    generation: current.generation,
                    revision: message.revision,
                    lane: message.command.lane,
                });
            }
        }
    }
    close() {
        this.#disposeAuthority();
    }
}
export function createSimulationRuntime(io) {
    return new DojangRuntime(io);
}
