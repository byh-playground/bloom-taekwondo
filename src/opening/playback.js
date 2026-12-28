import { createScenario } from '../../sdk/scenario.js';
import { createFilm } from './tour-film.js';

export function filmTimeline(film, { loop = false, onEnd } = {}) {
    const tickRate = 60;
    return createScenario({
        definition: { seed: 1, tickRate, endTick: Math.round(film.duration * tickRate), timeline: [], loop },
        canAdvance: () => !document.hidden,
        onEnd,
        createRun: () => ({
            step() {},
            render: ({ timeMs }) => film.paint(timeMs / 1000),
            dispose() {},
        }),
    });
}

// Exactly one disposable film at a time for each dialog.
export class TourPlayer {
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
    play(shot, finish) {
        this.stop();
        this.#finish = finish;
        const canvas = document.createElement('canvas');
        this.#canvas = canvas;
        this.#button.replaceChildren(canvas);
        this.#button.dataset.film = shot.kind;
        this.#button.hidden = false;
        this.#button.focus({ preventScroll: true });
        this.#request = requestAnimationFrame(() => {
            if (!canvas.getContext('webgl2', { antialias: true, alpha: false })) {
                this.#complete(false);
                return;
            }
            canvas.addEventListener('webglcontextlost', this.#lost);
            try {
                this.#film = createFilm(canvas, shot);
                this.#scenario = filmTimeline(this.#film, { onEnd: () => this.#complete() });
                this.#film.warm();
                document.addEventListener('visibilitychange', this.#visibility);
                this.#scenario.play();
            } catch (error) {
                console.error('도장깨기 장면 재생 실패', error);
                this.#complete(false);
            }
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
        delete this.#button.dataset.film;
        this.#button.replaceChildren();
        this.#scenario = this.#film = this.#canvas = this.#finish = null;
    }
}
