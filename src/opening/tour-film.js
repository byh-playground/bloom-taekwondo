import { WIN_DURATION } from './cues.js';
import { MathUtils } from 'three';
import { FilmSet } from './set.js';
import { OpeningFilm } from './film.js';
import { EntranceCuts } from './entrances.js';
import { VerdictCut } from './verdict.js';
import { ClassroomCut } from './classroom.js';

export function createFilm(canvas, shot) {
    return shot.kind === 'opening' ? new OpeningFilm(canvas) : new TourFilm(canvas, shot);
}

// Every reel has a fixed running time independent of match physics or the save.
class TourFilm {
    #set;
    #entrance;
    #verdict;
    #classroom;
    #rival;
    #switchAt;
    constructor(canvas, { kind, stage, winner, before, after }) {
        const s = (this.#set = new FilmSet(canvas, { tour: true }));

        this.#rival = stage;
        s.location(stage);
        this.#switchAt = 0;
        if (kind === 'entrance') {
            this.#entrance = new EntranceCuts(s, stage);
            this.duration = 4.6;
            return;
        }
        if (kind === 'result') {
            this.#verdict = new VerdictCut(s, winner);
            this.#switchAt = winner === 'draw' ? 2.65 : winner === 'player' ? WIN_DURATION : 3.38;
        }
        const recruit = kind === 'ending' || (winner === 'player' && after > before);
        if (recruit) this.#classroom = new ClassroomCut(s, stage, before, after);
        this.duration = this.#switchAt + (recruit ? (stage === 3 ? 10.5 : 4.5) : 0);
    }
    get statistics() {
        return this.#set.statistics;
    }
    dispose() {
        this.#set.dispose();
    }
    warm() {
        if (this.#classroom) this.paint(this.#switchAt + 3.4);
        if (this.#verdict) this.paint(2.8);
        if (this.#entrance) this.paint(2.5);
        this.paint(0);
    }
    paint(t) {
        const s = this.#set;
        const home = !!this.#classroom && t >= this.#switchAt;
        const time = home ? t - this.#switchAt : t;
        s.location(home ? null : this.#rival);
        if (this.#classroom) this.#classroom.visible = home;
        s.bag.visible = s.pig.visible = s.tv.visible = s.screen.visible = false;
        s.gate.visible = s.sill.visible = s.roll.visible = s.strip.visible = s.dust.visible = false;
        s.pin.visible = true;
        s.bindBand(17 + time, 1);
        s.grade(time, home ? 0.95 : 0.64);
        s.glass.uniforms.live.value = 0;
        s.glass.uniforms.iris.value =
            home && this.#rival === 3 ? MathUtils.smoothstep(t, this.duration - 0.86, this.duration - 0.05) : 0;
        s.sky.intensity = 1.34;
        s.sun.intensity = 3;
        s.key.intensity = 12;
        s.spot.intensity = 0;
        if (home) {
            this.#verdict?.hide();
            this.#classroom.paint(time);
        } else if (this.#entrance) this.#entrance.paint(t);
        else this.#verdict.paint(t);
    }
}
