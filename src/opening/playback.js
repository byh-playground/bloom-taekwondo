import { createScenario } from '../../sdk/scenario.js';
import { filmCues, WIN_DURATION } from './cues.js';
import { createFilm } from './tour-film.js';

// Sample the same clock as the poses. No audio during shader warm-up or frame inspection.
function accompaniment(shot, t) {
    if (shot.kind === 'opening') {
        if ((t > 3.05 && t < 7.36) || (t > 18.36 && t < 20.42)) return 0.09;
        return t > 13.65 ? 0.72 : 0.55;
    }
    if (shot.kind === 'entrance') return 0.5;
    if (shot.kind === 'result' && shot.winner !== 'player') return 0.17;
    if (shot.kind === 'ending' || (shot.stage === 3 && shot.after > shot.before && t >= WIN_DURATION)) {
        const home = shot.kind === 'ending' ? t : t - WIN_DURATION;
        return home < 5.6 ? 0.76 : home < 9.18 ? 0.085 : 0.39;
    }
    return 0.62;
}
export function filmTimeline(film, { loop = false, onEnd, sound, shot } = {}) {
    const cues = sound ? filmCues(shot) : [];
    let cursor = 0,
        last = -1;
    const tickRate = 60;
    return createScenario({
        definition: { seed: 1, tickRate, endTick: Math.round(film.duration * tickRate), timeline: [], loop },
        canAdvance: () => !document.hidden,
        onEnd,
        createRun: () => ({
            step() {},
            render: ({ timeMs }) => {
                const t = timeMs / 1000;
                film.paint(t);
                if (!sound) return;
                if (t < last) cursor = 0;
                last = t;
                sound.filmLevel(accompaniment(shot, t));
                while (cursor < cues.length && cues[cursor][0] <= t) {
                    const [at, id, gain, pan] = cues[cursor++];
                    if (t - at < 0.18) sound.play(id, gain, pan);
                }
            },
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
    #sound;
    constructor(button, sound) {
        this.#sound = sound;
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
                this.#scenario = filmTimeline(this.#film, { sound: this.#sound, shot, onEnd: () => this.#complete() });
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
        this.#sound.stop();
        this.#sound.filmLevel();
        this.#scenario?.dispose();
        this.#film?.dispose();
        this.#button.hidden = true;
        delete this.#button.dataset.film;
        this.#button.replaceChildren();
        this.#scenario = this.#film = this.#canvas = this.#finish = null;
    }
}
