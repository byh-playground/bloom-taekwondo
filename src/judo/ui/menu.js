/* global GAME_VERSION */
const el = (id) => document.getElementById(id);
const labels = { ai: '빠른 겨루기', online: '온라인 1대1', practice: '자유 연습', lesson: '조작 배우기' };
const results = { win: '승리', loss: '패배', draw: '무승부' };

export class Menu {
    dialog = el('panel');
    actions;
    sound = true;
    mode = 'demo';
    get blocked() {
        return this.dialog.open || this.mode === 'demo' || !!this.result;
    }

    constructor(actions) {
        this.actions = actions;
        el('match-start').onclick = () => actions.start('ai');
        el('practice').onclick = () => actions.start('practice');
        el('guide-open').onclick = () => actions.start('lesson');
        el('online').onclick = () =>
            this.show('select', '온라인 1대1', '한판을 먼저 따거나 60초 동안 상대를 더 많이 넘기면 승리해요.');
        el('public').onclick = () => actions.search();
        el('friend').onclick = () => actions.friend(false);
        el('copy').onclick = () => this.copy();
        el('invite-url').onclick = () => el('invite-url').select();
        el('cancel').onclick = () => actions.home();
        el('home').onclick = () => actions.home();
        el('menu').onclick = () => this.pause();
        el('resume').onclick = () => this.resume();
        el('restart').onclick = () => actions.start(this.mode);
        el('retry').onclick = () => this.show('select', '온라인 1대1', '대전 방식을 선택하세요.');
        el('again').onclick = () => {
            if (this.mode !== 'online') return actions.start('ai');
            this.show('rematch', '재대결 요청 중', '상대도 재대결을 선택하면 바로 시작해요.');
            actions.again();
        };
        el('mute').onclick = el('effects').onclick = () => {
            this.sound = !this.sound;
            el('mute').setAttribute('aria-pressed', String(!this.sound));
            el('mute').setAttribute('aria-label', this.sound ? '효과음 끄기' : '효과음 켜기');
            el('effects').textContent = this.sound ? '효과음 끄기' : '효과음 켜기';
            actions.sound(this.sound);
            el('mute').blur();
        };
        this.dialog.oncancel = (e) => {
            e.preventDefault();
            if (this.panel === 'pause') this.resume();
            else if (['select', 'wait', 'lost'].includes(this.panel)) actions.home();
        };
        addEventListener('keydown', (e) => {
            if (e.code === 'Escape' && !e.repeat && !this.blocked) {
                e.preventDefault();
                this.pause();
            }
        });
        this.home();
    }

    ready() {
        for (const button of el('choices').querySelectorAll('button')) button.disabled = false;
        el('version').textContent = 'v' + GAME_VERSION;
    }
    show(kind, heading, message) {
        this.clearStatus();
        this.panel = kind;
        if (kind === 'select') this.queue();
        if (['suspend', 'wait', 'rematch'].includes(kind)) {
            const started = performance.now();
            const progress = () => {
                const seconds = Math.floor((performance.now() - started) / 1000);
                el('elapsed').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
            };
            progress();
            this.timer = setInterval(progress, 1000);
        }
        el('heading').textContent = heading;
        el('message').textContent = message;
        el('message').hidden = !message;
        this.dialog.dataset.panel = kind;
        for (const node of this.dialog.querySelectorAll('[data-for]'))
            node.hidden = !node.dataset.for.split(' ').includes(kind);
        el('restart').hidden = kind !== 'pause' || this.mode === 'online';
        el('home').textContent = kind === 'pause' && this.mode === 'online' ? '대전 나가기' : '처음으로';
        if (!this.dialog.open) this.dialog.showModal();
        this.dialog.querySelector(':scope > button:not([hidden])')?.focus({ preventScroll: true });
    }
    async queue() {
        this.query = new AbortController();
        const { signal } = this.query;
        el('status').textContent = '대기 중인 상대를 확인하고 있어요';
        let status;
        try {
            status = await this.actions.status(signal);
        } catch {
            status = 'unknown';
        }
        if (!signal.aborted)
            el('status').textContent =
                status === 'waiting'
                    ? '공개 매칭에서 기다리는 상대가 있어요'
                    : status === 'empty'
                      ? '아직 대기 중인 상대가 없어요'
                      : '대기 인원을 확인할 수 없어요';
    }
    clearStatus() {
        clearInterval(this.timer);
        this.query?.abort();
    }
    close() {
        this.clearStatus();
        this.dialog.close();
        this.panel = null;
        el('invite-url').value = '';
    }
    home() {
        this.close();
        this.mode = 'demo';
        this.result = null;
        document.body.dataset.screen = 'home';
        document.body.dataset.mode = 'demo';
        el('main-menu').hidden = false;
    }
    play(mode) {
        if (mode === 'demo') return this.home();
        this.close();
        this.mode = mode;
        this.result = null;
        document.body.dataset.screen = 'play';
        document.body.dataset.mode = mode;
        el('main-menu').hidden = true;
        el('net').hidden = mode !== 'online';
        el('net').textContent = '연결 중';
        el('mode-name').textContent = labels[mode];
        el('score').hidden = !['ai', 'online'].includes(mode);
        el('mine').textContent = el('theirs').textContent = '0';
        el('clock').textContent = '1:00';
        el('clock').classList.remove('urgent');
        el('view').focus({ preventScroll: true });
    }
    pause() {
        if (this.blocked) return;
        this.actions.pause(true);
        this.show(
            'pause',
            this.mode === 'online' ? '온라인 대전 중' : '일시정지',
            this.mode === 'online'
                ? '메뉴를 열어도 경기는 계속됩니다.'
                : this.mode === 'ai'
                  ? '한판을 먼저 따거나 60초 동안 상대를 더 많이 넘기면 승리해요.'
                  : '',
        );
    }
    resume() {
        this.close();
        this.actions.pause(false);
        el('view').focus({ preventScroll: true });
    }

    wait(text, url) {
        const link = el('invite-url');
        if (url) link.value = url;
        this.show('wait', link.value ? '친구 초대' : '온라인 1대1', text);
        el('invite-link').hidden = !link.value;
        el('copy').textContent = '초대 링크 복사';
    }
    async copy() {
        const link = el('invite-url');
        const url = link.value;
        try {
            await navigator.clipboard.writeText(url);
            if (link.value === url) el('copy').textContent = '복사했어요';
        } catch {
            if (link.value !== url) return;
            link.focus();
            link.select();
            el('copy').textContent = '선택된 링크를 직접 복사하세요';
        }
    }
    lost() {
        el('invite-url').value = '';
        this.show('lost', '연결이 끊겼어요', '인터넷 연결을 확인하세요. 초대가 만료됐다면 새 링크가 필요해요.');
    }
    suspend(value) {
        if (value) {
            if (this.panel !== 'suspend') this.beforeSuspend = this.panel;
            this.show('suspend', '다시 연결하는 중', '연결이 복구될 때까지 기다려 주세요.');
        } else if (this.panel === 'suspend') {
            if (this.beforeSuspend === 'rematch')
                this.show('rematch', '재대결 요청 중', '상대의 응답을 기다리고 있어요.');
            else if (this.result) this.finish();
            else this.resume();
        }
    }
    update(frame) {
        if (this.result || (this.mode !== 'ai' && this.mode !== 'online')) return;
        const seconds = Math.max(0, Math.ceil(frame.seconds));
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        if (el('clock').textContent !== time) {
            el('clock').textContent = time;
            el('clock').classList.toggle('urgent', seconds <= 10);
        }
        if (frame.net) {
            const { tick, confirmed } = frame.net;
            const slow = tick - confirmed > 5;
            const network = el('net');
            const label = slow ? '동기화 지연' : '온라인';
            if (network.textContent !== label) {
                network.textContent = label;
                network.classList.toggle('slow', slow);
            }
        }
        const [mine, theirs] = frame.score;
        if (el('mine').textContent !== String(mine)) el('mine').textContent = mine;
        if (el('theirs').textContent !== String(theirs)) el('theirs').textContent = theirs;
        if (frame.ended) {
            this.result = frame;
            if (this.panel !== 'suspend') this.finish();
        }
    }
    finish() {
        document.body.dataset.screen = 'result';
        const f = this.result;
        const label = f.ippons || f.opponentIppons ? '한판' : '시간 종료';
        el('again').textContent = this.mode === 'online' ? '재대결' : '다시 겨루기';
        this.show('result', results[f.result], label + '　·　나 ' + f.score[0] + ' 대 ' + f.score[1] + ' 상대');
    }
}
