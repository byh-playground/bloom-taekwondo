import { createScenario } from '../../sdk/scenario.js';
import { OpeningFilm, DURATION } from './film.js';

export function openingTimeline(film, { loop = false, onEnd } = {}) {
    const tickRate = 60;
    return createScenario({
        definition: { seed: 1, tickRate, endTick: DURATION * tickRate, timeline: [], loop },
        canAdvance: () => !document.hidden,
        onEnd,
        createRun: () => ({
            step() {},
            render: ({ timeMs }) => film.paint(timeMs / 1000),
            dispose() {},
        }),
    });
}

// This player lives only between opening the invitation and selecting a rival.
export class TourOpening {
    #button;
    #canvas;
    #film;
    #scenario;
    #finish;
    #request;
    constructor(button) {
        this.#button = button;
        button.onclick = () => this.#complete();
    }
    play(finish) {
        this.stop();
        this.#finish = finish;
        const canvas = document.createElement('canvas');
        this.#canvas = canvas;
        this.#button.replaceChildren(canvas);
        this.#button.hidden = false;
        this.#button.focus({ preventScroll: true });
        this.#request = requestAnimationFrame(() => {
            if (!canvas.getContext('webgl2', { antialias: true, alpha: false })) {
                this.#complete(false);
                return;
            }
            canvas.addEventListener('webglcontextlost', this.#lost);
            this.#film = new OpeningFilm(canvas);
            this.#scenario = openingTimeline(this.#film, { onEnd: () => this.#complete() });
            this.#film.warm();
            document.addEventListener('visibilitychange', this.#visibility);
            this.#scenario.play();
        });
    }
    #lost = () => this.#complete(false);
    #visibility = () => {
        if (document.hidden) this.#scenario.pause();
        else this.#scenario.play();
    };
    #complete(watched = true) {
        const done = this.#finish;
        this.stop();
        done?.(watched);
    }
    stop() {
        if (!this.#canvas) return;
        cancelAnimationFrame(this.#request);
        document.removeEventListener('visibilitychange', this.#visibility);
        this.#canvas.removeEventListener('webglcontextlost', this.#lost);
        this.#scenario?.dispose();
        this.#film?.dispose();
        this.#button.hidden = true;
        this.#button.replaceChildren();
        this.#scenario = this.#film = this.#canvas = this.#finish = null;
    }
}
