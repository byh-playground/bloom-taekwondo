import { TourPlayer } from '../opening/playback.js';
import { createSave, localStorageAdapter } from '../../sdk/save.js';

import { STARTING_MEMBERS, RIVALS } from './rivals.js';
export class DojangTour {
    #id;
    #panel;
    #save;
    #cleared = 0;
    #selected = 0;
    #ready;
    #page;
    #buttons;
    #generation = 0;
    #player;
    #resultPlayer;
    #motion = matchMedia('(prefers-reduced-motion: reduce)');
    get #automatic() {
        return this.#hasWebGL && !this.#motion.matches;
    }
    #seen = false;
    #hasWebGL;
    constructor(id, start, home, sound) {
        this.#id = id;
        this.#panel = id('tour');
        this.#player = new TourPlayer(id('tour-film'), sound);
        this.#resultPlayer = new TourPlayer(id('result-film'), sound);
        this.#hasWebGL = document.querySelector('canvas').dataset.renderer === 'webgl2';
        id('tour-close').onclick = home;
        this.#panel.oncancel = (e) => {
            e.preventDefault();
            home();
        };
        this.#buttons = RIVALS.map((r, i) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = r.seal;
            button.onclick = () => this.#visit(i);
            id('tour-stamps').append(button);
            return button;
        });
        id('tour-action').onclick = () => {
            if (this.#page === 'ending') this.#visit(0);
            else if (this.#page === 'visit') {
                const stage = this.#selected;
                if (this.#automatic) this.#play({ kind: 'entrance', stage }, () => start(stage));
                else start(stage);
            }
        };
        id('tour-replay').onclick = () =>
            this.#play({ kind: 'ending', stage: 3, before: RIVALS[2].members, after: RIVALS[3].members }, () =>
                this.#ending(),
            );
        id('tour-recap').onclick = () => this.#playOpening(this.#selected);
        id('tour-photo').onclick = () => this.#ending();
        this.#ready = this.#load();
    }
    async #load() {
        try {
            this.#save = createSave({
                key: 'invitation',
                adapter: localStorageAdapter({ prefix: 'bloom-taekwondo/tour/' }),
                version: 1,
                create: () => ({ cleared: 0 }),
                validate: ({ cleared }) => {
                    if (!Number.isInteger(cleared) || cleared < 0 || cleared > RIVALS.length)
                        throw Error('도장깨기 기록 오류');
                },
            });
            await this.#save.load();
            this.#cleared = this.#save.data.cleared;
            this.#seen = this.#save.data.openingSeen === true || this.#cleared > 0;
        } catch {
            this.#unavailable();
        }
        this.#menu();
    }
    #unavailable() {
        this.#save = null;
        for (const key of ['tour-warning', 'tour-result-warning'])
            this.#id(key).textContent = '기기에 저장할 수 없어 이 창에서만 진행됩니다.';
    }
    get members() {
        return RIVALS[this.#cleared - 1]?.members ?? STARTING_MEMBERS;
    }
    #menu() {
        this.#id('tour-progress').textContent = '관원 ' + this.members + '명';
    }
    unlocked(index) {
        return Number.isInteger(index) && index >= 0 && index < RIVALS.length && index <= this.#cleared;
    }
    async open(next) {
        const generation = ++this.#generation;
        await this.#ready;
        if (generation !== this.#generation) return;
        if (this.unlocked(next)) this.#visit(next);
        else if (this.#cleared === 4) this.#ending();
        else if (this.#cleared) this.#visit(this.#cleared);
        else if (!this.#seen && this.#automatic) {
            this.#playOpening(0);
            return;
        } else this.#visit(0);
        this.#panel.showModal();
        this.#id('tour-action').focus({ preventScroll: true });
    }
    #show(page, tag, title, action) {
        this.#page = page;
        this.#panel.dataset.page = page;
        this.#id('tour-tag').textContent = tag;
        this.#id('tour-roster').textContent = '관원 ' + this.members + '명';
        this.#id('tour-title').textContent = title;
        this.#id('tour-replay').hidden = page !== 'ending' || !this.#hasWebGL;
        this.#id('tour-action').textContent = action;
        this.#id('tour-recap').hidden = page !== 'visit' || !this.#hasWebGL;
        this.#id('tour-photo').hidden = page !== 'visit' || this.#cleared < 4;
        this.#id('tour-card').scrollTop = 0;
        if (this.#panel.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.#id('tour-art').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 270 });
        }
    }
    #play(shot, done) {
        this.#page = 'film';
        this.#panel.dataset.page = 'film';
        this.#id('tour-title').textContent = '도장깨기';
        if (!this.#panel.open) this.#panel.showModal();
        this.#player.play(shot, (ok) => {
            if (!ok) this.#hasWebGL = false;
            done(ok);
            if (this.#page !== 'film' && this.#panel.open) this.#id('tour-action').focus({ preventScroll: true });
        });
    }
    #playOpening(index) {
        this.#play({ kind: 'opening' }, (watched) => {
            if (watched && !this.#seen) {
                this.#seen = true;
                this.#persist(this.#cleared);
            }
            this.#visit(index);
        });
    }
    #ending() {
        this.#show('ending', '블룸태권도', '도장깨기 완주', '다시 겨루기');
    }
    #visit(index) {
        if (!this.unlocked(index)) return;
        this.#selected = index;
        const rival = RIVALS[index];
        this.#show(
            'visit',
            rival.time + '   /   ' + rival.gym,
            rival.name,
            index === 3 ? '총관장에게 도전' : '겨루기 시작',
        );
        this.#id('tour-art').dataset.stage = index;
        this.#id('tour-count').textContent = '도전장  ·  인장 ' + Math.min(this.#cleared, 3) + ' / 3';
        this.#buttons.forEach((button, i) => {
            button.disabled = i > this.#cleared;
            button.dataset.won = i < this.#cleared;
            button.setAttribute('aria-pressed', String(i === index));
            button.setAttribute(
                'aria-label',
                RIVALS[i].gym + (i < this.#cleared ? ' 승리' : i > this.#cleared ? ' 잠김' : ' 도전'),
            );
        });
    }
    enter(stage) {
        this.#generation++;
        this.#player.stop();
        this.#resultPlayer.stop();
        this.#panel.close();
        const rival = RIVALS[stage];
        this.#id('tour-result').hidden = true;
        this.#id('opponent-name').textContent = rival?.name ?? '상대';
        this.#id('final-name').textContent = rival?.name ?? '상대';
    }
    result(stage, winner, finish) {
        const before = this.members;
        const rival = RIVALS[stage],
            won = winner === 'player';
        this.#id('tour-result').hidden = false;
        this.#id('tour-seal').textContent = won ? rival.seal : winner === 'draw' ? '무승부' : '재도전';
        this.#id('tour-seal').dataset.won = won;
        this.#id('restart-match').textContent = !won
            ? '다시 도전'
            : stage === 3
              ? '기념사진 보기'
              : stage === 2
                ? '천하태권도 본관으로'
                : '다음 도장으로';
        if (won && this.#cleared === stage) {
            this.#seen = true;
            this.#cleared = stage + 1;
            this.#menu();
            this.#persist(this.#cleared);
        }
        const after = this.members;
        const roster = this.#id('tour-recruitment');
        roster.replaceChildren();
        roster.setAttribute('aria-label', '관원 ' + after + '명');
        for (let i = 0; i < after; i++) {
            const face = document.createElement('i');
            face.setAttribute('aria-hidden', 'true');
            if (i >= before) {
                face.className = 'new';
                face.style.animationDelay = (i - before) * 65 + 'ms';
            }
            roster.append(face);
        }
        if (this.#automatic)
            this.#resultPlayer.play({ kind: 'result', stage, winner, before, after }, (ok) => {
                if (!ok) this.#hasWebGL = false;
                finish();
                this.#id('restart-match').focus({ preventScroll: true });
            });
        else finish();
    }
    async #persist(cleared) {
        if (!this.#save) return;
        const advance = (draft) => {
            draft.cleared = Math.max(draft.cleared, cleared);
            draft.openingSeen = true;
        };
        try {
            try {
                await this.#save.update(advance);
            } catch (error) {
                if (error.kind !== 'conflict') throw error;
                await this.#save.load();
                await this.#save.update(advance);
            }
            this.#cleared = Math.max(this.#cleared, this.#save.data.cleared);
            this.#menu();
        } catch {
            this.#unavailable();
        }
    }
}
