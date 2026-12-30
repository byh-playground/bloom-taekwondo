import { BOARD_LIMIT } from './board-spec.js';
import { localStorageAdapter } from '../../sdk/save.js';
import { fractureTime } from './board-effects.js';

const validBest = (v) => (Number.isSafeInteger(v) && v >= 0 && v <= BOARD_LIMIT ? v : 0);

export class BoardHud {
    #id;
    #data;
    #store;
    #motion = matchMedia('(prefers-reduced-motion: reduce)');
    #attempt = 0;
    #status;
    #score = -1;
    #rackSize = 0;
    best = 0;
    ready;
    constructor(element, canvas) {
        this.#id = element;
        this.#data = canvas.dataset;
        this.ready = this.#load();
    }
    async #load() {
        try {
            this.#store = localStorageAdapter({ prefix: 'bloom-taekwondo/' });
            this.best = await this.#store.transact('board-best', (v) => ({ value: validBest(v) }));
        } catch {
            this.#store = null;
        }
        this.#caption();
    }
    #caption() {
        const node = this.#id('break-badge');
        node.textContent = this.best ? '최고 ' + this.best + '장' : '';
        node.hidden = !this.best;
        this.#id('board-best').textContent = String(this.best);
        this.#id('board-best-label').textContent = this.#store ? '최고' : '이 창 최고';
    }
    observe(boards) {
        const last = boards.last;
        if (!last?.finished || last.score <= this.best) return;
        this.best = last.score;
        this.#caption();
        if (!this.#store) return;
        this.#store
            .transact('board-best', (value) => ({ value: Math.max(validBest(value), this.best), write: true }))
            .catch(() => {
                this.#store = null;
                this.#caption();
            });
    }
    reset(mode) {
        this.#status = undefined;
        this.#attempt = 0;
        this.#score = -1;
        this.#rackSize = 0;
        for (const key of ['boardX', 'boardY', 'boardBest', 'boardAttempt', 'boardReady', 'boardCount', 'broken'])
            delete this.#data[key];
        this.#id('board-hud').hidden = mode !== 'break';
        this.#id('board-call').hidden = true;
        this.#id('board-count').textContent = '0';
        this.#id('board-slots').replaceChildren();
        delete this.#id('board-slots').dataset.key;
    }
    paint(boards, clock) {
        const { last, count, ready } = boards;
        this.observe(boards);
        const slots = this.#id('board-slots');

        const call = this.#id('board-call');
        const digits = this.#id('board-count');
        const age = last ? clock - last.time : Infinity;
        const show = !!last && age < 1.15;
        const n = show ? last.total : count;
        let score = 0;
        if (last) while (score < last.marks.length && clock >= fractureTime(last, score)) score++;
        if (this.#rackSize !== n) {
            slots.replaceChildren(...Array.from({ length: n }, () => document.createElement('i')));
            this.#rackSize = n;
        }
        if (this.#score !== score || this.#attempt !== boards.attempt) {
            if (score > 0 && !this.#motion.matches) {
                digits.getAnimations().forEach((a) => a.cancel());
                digits.animate([{ transform: 'scale(1.38) rotate(-6deg)' }, { transform: 'none' }], {
                    duration: 175,
                    easing: 'ease-out',
                });
            }
            digits.textContent = String(score);
            this.#score = score;
            this.#attempt = boards.attempt;
        }
        const key = [n, show ? score : 0, this.best, !!show].join('/');
        if (slots.dataset.key !== key) {
            slots.dataset.key = key;
            for (let i = 0; i < n; i++) {
                slots.children[i].className = show && i < score ? 'split' : !show && i === this.best ? 'goal' : '';
            }
        }
        const announce = !!show && last.finished && score === last.score;
        if (announce && (call.hidden || call.dataset.attempt !== String(last.id))) {
            call.dataset.attempt = String(last.id);
            if (!call.hidden)
                for (const animation of call.getAnimations()) {
                    animation.currentTime = 0;
                    animation.play();
                }
            call.textContent =
                score === 0
                    ? '송판이 버텼다!'
                    : score === last.total
                      ? score + '장 완파!'
                      : last.record
                        ? '신기록 · ' + score + '장'
                        : score + '장 격파';
            call.dataset.record = String(last.record || score === last.total);
        }
        if (call.hidden === announce) call.hidden = !announce;

        const status = [this.best, score, count, ready, boards.attempt].join('/');
        if (status === this.#status) return;
        this.#status = status;
        this.#data.boardBest = String(this.best);
        this.#data.broken = String(score);
        this.#data.boardCount = String(count);
        this.#data.boardReady = String(ready);
        this.#data.boardAttempt = String(boards.attempt);
    }
}
