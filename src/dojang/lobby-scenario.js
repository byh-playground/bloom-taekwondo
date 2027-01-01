import { createScenario } from '../../sdk/scenario.js';
import { Dojang } from './simulation.js';

const DEFINITION = Object.freeze({
    seed: 1,
    tickRate: 60,
    endTick: 540,
    loop: true,
    timeline: [
        { tick: 2, kick: 'body' },
        { tick: 180, jump: true },
        { tick: 181, kick: 'high' },
        { tick: 360, move: true },
        { tick: 390, move: false, kick: 'body' },
    ],
});
class LobbyRun {
    #game = new Dojang({ mode: 'match' });
    #moving = false;
    frame = this.#game.snapshot();
    step({ dtMs, events }) {
        let command = {};
        for (const event of events) {
            if (event.move !== undefined) this.#moving = event.move;
            command = { ...command, ...event };
        }
        const aim = command.kick && this.frame.bag;
        this.frame = this.#game.advance({
            x: 0,
            z: this.#moving ? 1 : 0,
            dt: dtMs / 1000,
            jump: !!command.jump,
            attack: aim
                ? {
                      kind: command.kick === 'high' ? 'heavy' : 'light',
                      target: { ...aim, y: aim.y + (command.kick === 'high' ? 0.45 : 0) },
                  }
                : null,
        });
    }
    get contactPose() {
        return this.#game.contactPose;
    }
    dispose() {
        this.#game.free();
    }
}
// The menu scenario steps in the same Worker clock, never from a RAF request.
export class LobbyScenario {
    #scenario;
    #run;
    #generation = 0;
    constructor() {
        this.#scenario = createScenario({
            definition: DEFINITION,
            createRun: () => {
                this.#generation++;
                return (this.#run = new LobbyRun());
            },
        });
        this.#scenario.play({ automatic: false });
    }
    step() {
        this.#scenario.step();
        return { ...this.#run.frame, poseGeneration: this.#generation };
    }
    get contactPose() {
        return this.#run.contactPose;
    }
    close() {
        this.#scenario.stop();
    }
}
