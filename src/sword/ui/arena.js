import { WorkerPacketRoute } from '../../../sdk/simulation-host.js';
import { Duel } from '../session/online.js';
import { Panel } from './panel.js';
import { Replay } from '../view/replay.js';
import { Stroke } from '../simulation/stroke.js';
/* global GAME_VERSION */
const id = (name) => document.getElementById(name);
export class Arena {
    epoch = 0;
    panel = new Panel();
    replay = new Replay();
    mode = 'demo';
    lessonStep = 0;
    get online() {
        return this.mode === 'host' || this.mode === 'guest';
    }
    get playing() {
        return document.body.dataset.screen === 'play' && !this.panel.element.open && !this.paused;
    }
    constructor(worker, render, stop, volume, prepareRing) {
        this.worker = worker;
        this.render = render;
        this.stop = stop;
        this.prepareRing = prepareRing;
        this.duel = new Duel({
            start: (...args) => this.start(...args),
            wait: (message, url) => {
                this.post('paused', true);
                this.panel.show('온라인 1대1', [['취소', () => this.home()]], message);
                if (url) this.panel.link(url);
            },
            packet: (message) => this.post('packet', message),
            lost: () => {
                this.home();
                this.panel.show(
                    '연결이 끊겼어요',
                    [
                        ['다시 찾기', () => this.duel.search()],
                        ['처음으로', () => this.home()],
                    ],
                    '네트워크 상태와 초대 링크의 유효 시간을 확인해 주세요.',
                );
            },
            suspend: (paused) => {
                if (paused) this.stop();
                this.paused = paused;
                if (paused) this.panel.show('다시 연결하는 중', [['처음으로', () => this.home()]]);
                else if (this.latest?.ended) this.result();
                else this.panel.close();
            },
        });
        id('match-start').onclick = () => this.start('ai');
        id('practice').onclick = () => this.start('practice');
        id('fruit').onclick = () => this.start('fruit');
        id('menu').onclick = () => this.menu();
        id('ring-start').onclick = () => {
            this.duel.selectMode('sword-ring');
            this.prepareRing();
            this.panel.show(
                '목검 장외전',
                [
                    ['AI 대결', () => this.start('ring')],
                    ['온라인 매칭', () => this.duel.search()],
                    ['친구 초대', () => this.duel.friend(false)],
                    ['취소', () => this.home()],
                ],
                '목검으로 상대를 밀어내고 발판 밖으로 떨어뜨리세요.',
            );
        };
        id('online').onclick = () => {
            this.duel.selectMode('sword');
            this.panel.show('온라인 1대1', [
                ['공개 매칭', () => this.duel.search()],
                ['친구 초대', () => this.duel.friend(false)],
                ['취소', () => this.home()],
            ]);
        };
        id('guide-open').onclick = () => this.guide(() => this.panel.close(), true);
        id('lesson-close').onclick = () => this.endLesson();
        id('angle').onclick = () => this.replay.next();
        id('finish').onclick = () => this.result();
        id('volume').oninput = () => volume(+id('volume').value);
        id('mute').onclick = () => volume(+id('volume').value ? 0 : 75);
        this.panel.element.oncancel = (e) => {
            e.preventDefault();
            if (this.mode === 'demo') this.home();
            else if (!this.latest?.ended && !this.paused) this.resume();
        };
        worker.onmessage = ({ data }) => {
            if (data.ready) {
                id('match-start').disabled = false;
                id('guide-open').disabled = false;
                id('fruit').disabled = false;
                id('version').textContent = 'v' + GAME_VERSION;
                if (!this.epoch) this.start('demo');
                if (location.hash.startsWith('#invite=')) {
                    const mode = this.duel.inviteMode(location.href);
                    if (mode === 'sword-ring') this.prepareRing();
                    this.duel.selectMode(mode);
                    this.panel.show('친구 대전', [
                        ['입장', () => this.duel.friend(true)],
                        ['취소', () => this.home()],
                    ]);
                }
                return;
            }
            if (data.epoch !== this.epoch) return;
            if (data.packet) return this.duel.link?.receive(data.packet);
            if (data.failed) return this.duel.fail();
            const local = data.local;
            if (!local) return;
            this.latest = local;
            this.updateLesson(local);
            for (const frame of data.confirmed ?? []) {
                this.bindInjuries(frame);
                this.replay.record(frame);
            }
            this.bindInjuries(local);
            this.render(local);
            if (!local.net && this.mode !== 'demo' && !local.fruit) this.replay.record(local);
            if (!local.ended) return;

            if (this.mode === 'demo') return this.restartDemo();
            if (local.ring) {
                this.pendingRingResult = true;
                this.duel.finished = true;
            } else this.result();
        };
    }
    bindInjuries(frame) {
        frame.injuries = frame.wounds.map((w, i) => (frame.cut?.victim === i ? frame.cut : w));
        frame.injuries.forEach((w, i) => {
            if (w && !w.surfaces) w.surfaces = this.previous?.[i]?.surfaces;
        });
        this.previous = frame.injuries;
    }
    restartDemo() {
        this.previous = null;
        this.post('start', 'demo');
    }
    post(type, value, seat = 0) {
        this.worker.postMessage({ type, value, seat, epoch: this.epoch });
    }
    input(type, value) {
        if (!this.playing || !this.latest || this.latest.cut || this.latest.ring?.loss) return;
        if (this.lessonStep === 1 && type === 'blade' && value.kind === 'hover')
            this.lessonAim = !Stroke.outside(value.point);
        this.post(type, value);
    }
    start(mode, roundId, connection, round) {
        if (mode === 'ring' || roundId?.startsWith('sword-ring:')) this.prepareRing();
        this.endLesson();
        this.stop();
        this.epoch++;
        this.latest = this.previous = null;
        this.mode = mode;
        this.paused = false;
        this.pendingRingResult = false;
        this.ringPresented = false;
        this.replay = new Replay();
        this.panel.close();
        id('main-menu').hidden = mode !== 'demo';
        id('watching').hidden = true;
        document.body.dataset.screen = mode === 'demo' ? 'home' : 'play';
        document.body.dataset.mode = mode;
        const start = (channel, transfer) =>
            this.worker.postMessage({ type: 'start', value: mode, epoch: this.epoch, id: roundId, channel }, transfer);
        if (!WorkerPacketRoute.offer(connection, 32 + round, start)) start();
        clearTimeout(this.hint);
        id('tip').hidden = true;
        if (!this.taught && ['ai', 'practice'].includes(mode)) {
            this.taught = true;
            id('tip').textContent = '원 안: 막기 가능 · 원 밖: 베기 가능, 막기 불가';
            id('tip').hidden = false;
            this.hint = setTimeout(() => (id('tip').hidden = true), 2600);
        }
    }
    home() {
        this.duel.close();
        if (location.hash.startsWith('#invite=')) history.replaceState(null, '', location.pathname + location.search);
        this.start('demo');
    }
    guide(back, canPractice = false) {
        const actions = canPractice
            ? [
                  ['연습하기', () => this.startLesson()],
                  ['닫기', back],
              ]
            : [['계속하기', back]];
        this.panel.show('검 다루기', actions);
        this.panel.element.classList.add('guide-panel');
        id('content').prepend(id('guide-template').content.cloneNode(true));
    }
    startLesson() {
        this.start('practice');
        clearTimeout(this.hint);
        id('tip').hidden = true;
        this.lessonStep = 1;
        this.lessonAim = false;
        this.lessonTouch = matchMedia('(any-pointer: coarse)').matches;
        id('lesson-text').textContent = '1/2 · 원 안의 검은 상대의 칼을 막을 수 있어요';
        id('lesson').hidden = false;
    }
    updateLesson(frame) {
        if (this.lessonStep === 1 && this.lessonAim && !frame.outside && !frame.phase) {
            this.lessonStep = 2;
            id('lesson-text').textContent = this.lessonTouch
                ? '2/2 · 원 밖에서 탭하면 베지만 막을 수 없어요'
                : '2/2 · 원 밖에서 좌클릭하면 베지만 막을 수 없어요';
        } else if (this.lessonStep === 2 && frame.outside && frame.phase === 'draw') {
            this.endLesson();
            id('tip').textContent = '원 안에서는 막기, 원 밖에서는 베기가 가능해요';
            id('tip').hidden = false;
            this.hint = setTimeout(() => (id('tip').hidden = true), 2600);
        }
    }
    endLesson() {
        this.lessonStep = 0;
        id('lesson').hidden = true;
    }
    menu() {
        if (!this.playing) return;
        this.stop();
        if (!this.online) this.post('paused', true);
        const actions = [
            ['계속하기', () => this.resume()],
            ['조작법', () => this.guide(() => this.resume())],
            [
                '효과음 ' + (+id('volume').value ? '끄기' : '켜기'),
                () => {
                    id('mute').click();
                    this.resume();
                },
            ],
        ];
        if (!this.online) actions.push(['다시 배치', () => this.start(this.mode)]);
        this.panel.show(
            this.online ? '온라인 대전 중' : '일시정지',
            [...actions, ['처음으로', () => this.home()]],
            this.online ? '메뉴를 열어도 경기는 계속됩니다.' : '',
        );
    }
    resume() {
        this.panel.close();
        if (!this.online) this.post('paused', false);
    }
    presentedRing(frame) {
        if (this.mode === 'ring' && !this.ringPresented && frame === this.latest) {
            this.ringPresented = true;
            this.post('presented');
        }
    }
    completeRing(finishedFall) {
        if (!finishedFall) return;
        if (this.pendingRingResult) {
            this.pendingRingResult = false;
            if (this.replay.prepareRing()) this.watchReplay();
            else this.result();
        } else if (this.replay.angle && this.replay.timeline) this.result();
    }
    watchReplay() {
        this.endLesson();
        this.duel.finished = true;
        this.panel.close();
        document.body.dataset.screen = 'replay';
        id('watching').hidden = false;
        id('angle').hidden = !!this.replay.timeline;
        id('replay-label').hidden = !this.replay.timeline;
        this.replay.play(performance.now());
    }
    result() {
        this.pendingRingResult = false;
        this.endLesson();
        this.duel.finished = true;
        id('tip').hidden = true;
        id('watching').hidden = true;
        this.replay.angle = 0;
        this.render(this.latest);
        document.body.dataset.screen = 'result';
        const again = () => {
            if (!this.online) return this.start(this.mode);
            this.panel.show('재대결 요청 중', [['처음으로', () => this.home()]], '상대가 수락하면 바로 시작합니다.');
            this.duel.again();
        };
        const replay = () => this.watchReplay();
        if (this.latest.fruit) {
            const { cuts, total } = this.latest.fruit;
            this.panel.show(
                '과일 베기 완료',
                [
                    ['다시 도전', again],
                    ['처음으로', () => this.home()],
                ],
                '자른 과일 ' + cuts + ' / ' + total + '개',
            );
            return;
        }
        this.panel.show(
            this.mode === 'practice'
                ? '연습 완료'
                : this.latest.ring
                  ? this.latest.ring.loss === 'both'
                      ? '무승부'
                      : this.latest.ring.loss === 'opponent'
                        ? '승리'
                        : '패배'
                  : this.latest.cut.victim
                    ? '승리'
                    : '패배',
            [
                [this.mode === 'practice' ? '다시 연습' : '재대결', again],
                [this.latest.ring ? '장외 다시 보기' : '결정타 다시 보기', replay],
                ['처음으로', () => this.home()],
            ],
            (this.latest.ring ? '장외' : this.latest.result.label) + '　·　적중 ' + this.latest.score.join(' 대 '),
        );
    }
    review(now) {
        if (!this.replay.angle) return;
        const frame = this.replay.sample(now);
        if (frame) {
            id('watching').dataset.cut = String(this.replay.cut);
            this.render(frame);
        } else this.result();
    }
}
