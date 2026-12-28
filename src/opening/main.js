import { createScenario } from '../../sdk/scenario.js';
import { OpeningFilm, DURATION } from './film.js';

const canvas = document.querySelector('canvas');
const film = new OpeningFilm(canvas);
const tickRate = 60;
const scenario = createScenario({
    definition: { seed: 1, tickRate, endTick: DURATION * tickRate, timeline: [], loop: true },
    canAdvance: () => !document.hidden,
    createRun: () => ({
        step() {},
        render: ({ timeMs }) => film.paint(timeMs / 1000),
        dispose() {},
    }),
});
film.warm();
const params = new URLSearchParams(location.search);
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
