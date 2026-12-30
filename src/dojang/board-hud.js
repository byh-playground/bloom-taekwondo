import { GATES, ROUND_SECONDS } from './board-arcade.js';
import { BOARD_LIMIT } from './board-spec.js';
import { localStorageAdapter } from '../../sdk/save.js';
import { fractureTime } from './board-effects.js';

const validRecord = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const validBest = (v) => (v <= BOARD_LIMIT ? validRecord(v) : 0);

export class BoardHud {
    #id;
    #data;
    #store;
    #motion = matchMedia('(prefers-reduced-motion: reduce)');
    #attempt = 0;
    #status;
    #high = 0;
    #previous = 0;
    #stage = 1;
    #advancedAttempt;
    #arcadeStatus;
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
            this.#high = await this.#store.transact('arcade-high', (v) => ({ value: validRecord(v) }));
            this.best = await this.#store.transact('board-best', (v) => ({ value: validBest(v) }));
            this.movingBest = await this.#store.transact('moving-best', (v) => ({ value: validRecord(v) }));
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
        movingBadge.textContent = [
            this.#high ? '최고 ' + this.#high + '점' : '',
            this.movingBest ? '연속 ' + this.movingBest + '회' : '',
        ]
            .filter(Boolean)
            .join(' · ');
        movingBadge.hidden = !this.movingBest && !this.#high;
        this.#id('board-best').textContent = String(this.best);
        this.#id('board-best-label').textContent = this.#store ? '최고' : '이 창 최고';
    }
    #save(key, best, validate) {
        this.#caption();
        if (!this.#store) return;
        this.#store
            .transact(key, (value) => ({ value: Math.max(validate(value), best), write: true }))
            .catch(() => {
                this.#store = null;
                this.#caption();
            });
    }
    observe(boards) {
        if (boards.arcade?.score > this.#high) {
            this.#high = boards.arcade.score;
            this.#save('arcade-high', this.#high, validRecord);
        }
        const { moving, last } = boards;
        if (!moving && !last?.finished) return;
        const best = moving ? validRecord(boards.best) : validBest(last.score);
        if (best <= (moving ? this.movingBest : this.best)) return;
        if (moving) this.movingBest = best;
        else this.best = best;
        this.#save(moving ? 'moving-best' : 'board-best', best, moving ? validRecord : validBest);
    }
    reset(mode) {
        this.#status = undefined;
        this.#arcadeStatus = undefined;
        this.#stage = 1;
        this.#advancedAttempt = undefined;
        this.#previous = this.#high;
        this.#id('board-sight').hidden = true;
        this.#id('arcade-hud').hidden = mode !== 'moving';

        this.#id('moving-start').querySelector('span').textContent =
            '따라가서 ' + ROUND_SECONDS + '초 안에 ' + GATES[0] + '점!';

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
            'arcadeStage',
            'arcadeScore',
            'arcadeSeconds',
            'arcadeBest',
        ])
            delete this.#data[key];
        if (mode === 'moving')
            this.#arcade({ stage: 1, score: 0, target: GATES[0], remaining: ROUND_SECONDS, ended: false }, 0);
        this.#id('board-hud').hidden = mode !== 'break';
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
    #arcade({ stage, score, target, remaining, ended }, attempt) {
        const seconds = Math.ceil(remaining);
        const status = [stage, score, seconds, this.#high].join('/');
        if (status === this.#arcadeStatus) return;
        this.#arcadeStatus = status;
        if (this.#stage !== stage) {
            this.#advancedAttempt = attempt;
            this.#stage = stage;
        }
        const id = this.#id;
        const stageName = target ? stage + '단계' : '마지막';
        if (score > 0 && score !== Number(this.#data.arcadeScore) && !this.#motion.matches) {
            const digits = id('arcade-score');
            digits.getAnimations().forEach((a) => a.cancel());
            digits.animate([{ transform: 'scale(1.28) rotate(-5deg)' }, { transform: 'none' }], {
                duration: 190,
                easing: 'ease-out',
            });
        }
        id('arcade-stage').textContent = stageName;
        id('arcade-score').textContent = String(score);
        id('arcade-target').textContent = target ? ' / ' + target + '점' : '점';
        const chase = id('arcade-chase');
        chase.hidden = !!target;
        if (!target) chase.textContent = score > this.#previous ? '신기록!' : '최고 ' + this.#previous + '점';
        id('arcade-seconds').textContent = String(seconds);
        id('arcade-hud').toggleAttribute('data-urgent', seconds <= 5);
        const start = GATES[stage - 2] ?? 0;
        id('arcade-track').style.transform =
            'scaleX(' + (target ? (score - start) / (target - start) : remaining / ROUND_SECONDS) + ')';
        Object.assign(this.#data, {
            arcadeStage: stage,
            arcadeScore: score,
            arcadeSeconds: seconds,
            arcadeBest: this.#high,
        });
        if (ended) {
            const record = score > this.#previous;
            id('arcade-summary').textContent = target
                ? stageName + ' 종료' + (record ? ' · 신기록!' : '')
                : '전 단계 통과';
            id('arcade-title').textContent = target
                ? target - score + '점만 더 내면 ' + (stage === GATES.length ? '마지막 단계' : stage + 1 + '단계') + '!'
                : record
                  ? '최고 기록을 깼어요!'
                  : '다음엔 ' + (this.#high + 1) + '점에 도전!';
            id('arcade-total').textContent = String(score);
            const improvement = record && this.#previous ? '  ·  이전보다 ' + (score - this.#previous) + '점 상승' : '';
            const gap = target && !record && this.#previous ? '  ·  신기록까지 ' + (this.#high + 1 - score) + '점' : '';
            id('arcade-record').textContent =
                (this.#store ? '최고 ' : '이 창 최고 ') + this.#high + '점' + improvement + gap;
        }
    }
    #fixedScore(n, score, show, attempt) {
        const slots = this.#id('board-slots');
        const digits = this.#id('board-count');
        if (this.#rackSize !== n) {
            slots.replaceChildren(...Array.from({ length: n }, () => document.createElement('i')));
            this.#rackSize = n;
        }

        if (this.#score !== score || this.#attempt !== attempt) {
            digits.getAnimations().forEach((a) => a.cancel());
            if (score > 0 && !this.#motion.matches) {
                digits.animate([{ transform: 'scale(1.38) rotate(-6deg)' }, { transform: 'none' }], {
                    duration: 175,
                    easing: 'ease-out',
                });
            }
            digits.textContent = String(score);
            this.#score = score;
            this.#attempt = attempt;
        }
        const key = [n, show ? score : 0, this.best, !!show].join('/');
        if (slots.dataset.key !== key) {
            slots.dataset.key = key;
            for (let i = 0; i < n; i++) {
                slots.children[i].className = show && i < score ? 'split' : !show && i === this.best ? 'goal' : '';
            }
        }
    }
    #points(last, arcade, stageUp) {
        const points = '+' + last.score + '점';
        if (stageUp) return points + ' · ' + (arcade.target ? arcade.stage + '단계!' : '마지막 도전!');
        if (this.#previous && arcade.score > this.#previous && arcade.score - last.score <= this.#previous)
            return points + ' · 신기록!';
        return last.streak > 1 ? points + ' · ' + last.streak + '연속!' : points;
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
        if (boards.arcade) this.#arcade(boards.arcade, boards.attempt);
        const best = moving ? this.movingBest : this.best;

        const call = this.#id('board-call');
        const age = last ? clock - last.time : Infinity;
        const show = !!last && age < 1.15;
        const n = show ? last.total : count;
        let score = 0;
        if (last) while (score < last.marks.length && clock >= fractureTime(last, score)) score++;
        if (!moving) this.#fixedScore(n, score, show, boards.attempt);
        const stageUp = moving && this.#advancedAttempt === last?.id;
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
                      ? this.#points(last, boards.arcade, stageUp)
                      : score === last.total
                        ? score + '장 완파!'
                        : last.record
                          ? '신기록 · ' + score + '장'
                          : score + '장 격파';
            call.dataset.record = String(
                moving ? stageUp || score === last.total : last.record || score === last.total,
            );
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
