import { BOARD_LIMIT } from './board-spec.js';
import { localStorageAdapter } from '../../sdk/save.js';
import { fractureTime } from './board-effects.js';

const validStreak = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const validBest = (v) => (v <= BOARD_LIMIT ? validStreak(v) : 0);

export class BoardHud {
    #id;
    #data;
    #store;
    #motion = matchMedia('(prefers-reduced-motion: reduce)');
    #attempt = 0;
    #status;
    #moving = false;
    #misses = 0;
    #missedAttempt;
    #score = -1;
    #rackSize = 0;
    best = 0;
    movingBest = 0;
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
            this.movingBest = await this.#store.transact('moving-best', (v) => ({ value: validStreak(v) }));
        } catch {
            this.#store = null;
        }
        this.#caption();
    }
    #caption() {
        const node = this.#id('break-badge');
        node.textContent = this.best ? '최고 ' + this.best + '장' : '';
        node.hidden = !this.best;
        const movingBadge = this.#id('moving-badge');
        movingBadge.textContent = this.movingBest ? '최고 연속 ' + this.movingBest + '회' : '';
        movingBadge.hidden = !this.movingBest;
        this.#id('board-best').textContent = String(this.#moving ? this.movingBest : this.best);
        this.#id('board-best-label').textContent = this.#store ? '최고' : '이 창 최고';
    }
    observe(boards) {
        const { moving, last } = boards;
        if (!moving && !last?.finished) return;
        const best = moving ? validStreak(boards.best) : validBest(last.score);
        if (best <= (moving ? this.movingBest : this.best)) return;
        if (moving) this.movingBest = best;
        else this.best = best;
        this.#caption();
        if (!this.#store) return;
        this.#store
            .transact(moving ? 'moving-best' : 'board-best', (value) => ({
                value: Math.max(moving ? validStreak(value) : validBest(value), best),
                write: true,
            }))
            .catch(() => {
                this.#store = null;
                this.#caption();
            });
    }
    reset(mode) {
        this.#status = undefined;
        this.#moving = mode === 'moving';
        this.#misses = 0;
        this.#missedAttempt = undefined;
        this.#attempt = 0;
        this.#score = -1;
        this.#rackSize = 0;
        for (const key of [
            'boardX',
            'boardY',
            'boardBest',
            'boardAttempt',
            'boardReady',
            'boardCount',
            'broken',
            'boardStreak',
            'boardMisses',
        ])
            delete this.#data[key];
        this.#id('board-hud').hidden = mode !== 'break' && !this.#moving;
        this.#id('board-label').textContent = this.#moving ? '연속' : '격파';
        this.#id('board-unit').textContent = this.#id('board-best-unit').textContent = this.#moving ? '회' : '장';
        this.#caption();
        this.#id('board-call').hidden = true;
        this.#id('board-call').textContent = '';
        this.#id('board-count')
            .getAnimations()
            .forEach((a) => a.cancel());
        this.#id('board-count').textContent = '0';
        this.#id('board-slots').replaceChildren();
        delete this.#id('board-slots').dataset.key;
    }
    paint(boards, clock) {
        const { count, ready, moving, streak, misses } = boards;
        // Whiffs do not advance the rack attempt. Retire the previous contact's
        // splinters and callout even if the next frame arrives within their lifetime.
        if (moving && misses !== this.#misses) {
            this.#misses = misses;
            if (!streak) this.#missedAttempt = boards.attempt;
        }
        const last = moving && this.#missedAttempt === boards.attempt ? null : boards.last;
        this.observe(boards);
        const best = moving ? this.movingBest : this.best;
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
        const value = moving ? streak : score;
        if (this.#score !== value || this.#attempt !== boards.attempt) {
            digits.getAnimations().forEach((a) => a.cancel());
            if (value > 0 && (!moving || value > this.#score) && !this.#motion.matches) {
                digits.animate([{ transform: 'scale(1.38) rotate(-6deg)' }, { transform: 'none' }], {
                    duration: 175,
                    easing: 'ease-out',
                });
            }
            digits.textContent = String(value);
            this.#score = value;
            this.#attempt = boards.attempt;
        }
        const key = [n, show ? score : 0, best, !!show].join('/');
        if (slots.dataset.key !== key) {
            slots.dataset.key = key;
            for (let i = 0; i < n; i++) {
                slots.children[i].className =
                    show && i < score ? 'split' : !moving && !show && i === best ? 'goal' : '';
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
                    : moving
                      ? (last.record ? '신기록 · ' : '') + last.streak + '회 연속!'
                      : score === last.total
                        ? score + '장 완파!'
                        : last.record
                          ? '신기록 · ' + score + '장'
                          : score + '장 격파';
            call.dataset.record = String(last.record || (!moving && score === last.total));
        }
        if (call.hidden === announce) call.hidden = !announce;

        const status = [best, score, count, ready, boards.attempt, streak, misses].join('/');
        if (status === this.#status) return;
        this.#status = status;
        this.#data.boardBest = String(best);
        if (moving) {
            this.#data.boardStreak = String(streak);
            this.#data.boardMisses = String(misses);
        }
        this.#data.broken = String(score);
        this.#data.boardCount = String(count);
        this.#data.boardReady = String(ready);
        this.#data.boardAttempt = String(boards.attempt);
    }
}
