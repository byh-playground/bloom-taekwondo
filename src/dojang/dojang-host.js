import { createSimulationHost } from '../../sdk/simulation-host.js';
import { DojangFrameCodec } from './frame-codec.js';

// A single GameKit execution host serves practice, AI matches and online play.
export class DojangHost {
    #host;
    #pose;
    #receive;
    #event;
    #error;
    #ready;
    constructor({ receive, event, error }) {
        this.#receive = receive;
        this.#event = event;
        this.#error = error;
    }
    get ready() {
        return this.#ready;
    }
    get mode() {
        return this.#host?.mode;
    }
    start() {
        return (this.#ready ??= this.#open());
    }
    async #open() {
        const blobs = [];
        const url = (source, fallback) => {
            if (!source) return new URL(fallback, document.baseURI);
            const value = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
            blobs.push(value);
            return value;
        };
        try {
            this.#host = await createSimulationHost({
                runtimeModuleUrl: url(globalThis.__dojangRuntimeSource, './src/dojang/runtime.js'),
                workerUrl: url(globalThis.__dojangEndpointSource, './sdk/simulation-host-worker.js'),
                frameBytes: DojangFrameCodec.bytes,
                onEvent: (event) => this.#handle(event),
                onError: (error) => this.#error(error),
            });
            if (this.#host.mode === 'inline') console.warn('GameKit simulation adapter downgraded to inline');
            return this.#host;
        } finally {
            blobs.forEach((value) => URL.revokeObjectURL(value));
        }
    }
    send(command, transfer) {
        return this.#host?.send(command, transfer) ?? false;
    }
    #handle(event) {
        if (event.type === 'pose-generation') {
            this.#pose = null;
        } else if (event.type === 'pose-published') {
            this.#host.readFrame((bytes) => {
                this.#pose = DojangFrameCodec.read(bytes);
            });
            // A shared lane can expose a future pose before its reliable event.
            // Keep only that latest detached sample; do not pair it with old metadata.
            if (this.#pose?.sequence !== event.sequence) return;
            const pose = this.#pose;
            this.#pose = null;
            this.#receive(DojangFrameCodec.frame(event.metadata, pose.bodies), event.context);
        } else this.#event(event);
    }
    async close() {
        this.#pose = null;
        await this.#host?.close();
        this.#host = null;
    }
}
