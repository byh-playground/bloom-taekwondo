import { STARTING_MEMBERS, RIVALS } from '../dojang/rivals.js';
import { filmTimeline } from './playback.js';
import { createFilm } from './tour-film.js';

const canvas = document.querySelector('canvas');
const params = new URLSearchParams(location.search);
const shot = {
    kind: params.get('shot') ?? 'opening',
    stage: Number(params.get('stage') ?? 0),
    winner: params.get('winner') ?? 'player',
};
const sizes = [STARTING_MEMBERS, ...RIVALS.map((r) => r.members)];
const film = createFilm(canvas, { ...shot, before: sizes[shot.stage], after: sizes[shot.stage + 1] });
const scenario = filmTimeline(film, { loop: true });
film.warm();

if (params.has('frame')) {
    window.drawOpening = (seconds) => {
        film.paint(seconds);
        return film.statistics;
    };
    film.paint(Number(params.get('frame')));
} else {
    const start = () => {
        scenario.restart();
    };
    scenario.play();
    document.addEventListener('pointerdown', start);
    document.addEventListener('keydown', (e) => {
        if (e.code === 'Space') {
            e.preventDefault();
            if (scenario.state === 'playing') scenario.pause();
            else scenario.play();
        } else if (e.code === 'Enter') start();
    });
    let resumeOnShow = false;
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            resumeOnShow = scenario.state === 'playing';
            if (resumeOnShow) scenario.pause();
        } else if (resumeOnShow && scenario.state === 'paused') scenario.play();
    });
}
