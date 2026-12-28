import { InputTiming } from './input-timing.js';
import { Dojang } from './simulation.js';
import { demonstration } from './showcase.js';

// Same physical rules as online. Local commands retain the existing practice/AI clock.
export class LocalAuthority {
    #timing = new InputTiming();
    #game;
    #preview;
    #count = 0;
    #mode = 'practice';
    advance(command) {
        if (!this.#game || command.reset || (command.mode && command.mode !== this.#mode)) {
            this.#game?.free();
            this.#timing.reset();
            this.#mode = command.mode ?? 'practice';
            this.#game = new Dojang({ mode: this.#mode });
        }
        if (
            this.#preview &&
            (this.#mode !== 'practice' ||
                command.reset ||
                this.#preview.done ||
                command.show ||
                command.target ||
                command.attack ||
                command.jump ||
                command.push ||
                command.x ||
                command.z)
        ) {
            this.#preview.dispose();
            this.#preview = null;
        }
        if (command.show && this.#mode === 'practice') this.#preview = demonstration(this.#count++);
        const consumed = performance.timeOrigin + performance.now();
        const input = this.#timing.consume(command, consumed);
        if (!this.#preview) return this.#game.advance(input);
        const frame = this.#game.advance({
            dt: 0,
            x: 0,
            z: 0,
            inputElapsed: input.inputElapsed,
            clearAttack: input.clearAttack,
        });
        const take = this.#preview.step(command.dt);
        return { ...frame, root: [-0.55, 0, 0], bag: { x: 1.13, y: 1.29, z: 0 }, parts: take.parts, demo: take.label };
    }
    close() {
        this.#preview?.dispose();
        this.#game?.free();
        this.#preview = this.#game = null;
        this.#timing.reset();
    }
}
