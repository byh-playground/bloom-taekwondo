import { TourOpening } from '../opening/playback.js';
import { createSave, localStorageAdapter } from '../../sdk/save.js';

// Enrollment is derived from the existing cleared-stage record.
const STARTING_MEMBERS = 1;
const RIVALS = [
    {
        gym: '해뜰관',
        name: '민재',
        seal: '해뜰',
        time: '첫 도전',
        members: 2,
        lead: '해뜰관 앞에 ‘블룸태권도 관원 전원 방문’이라고 적혀 있다.',
        line: '너희 다 온 거야? 나 지금 실내화 스무 켤레 꺼내 놨는데.',
        style: '한 발씩 끊어 찬다. 발을 내리는 순간을 노려 보자.',
        win: '도장 찍었다. 우리 동생도 너희 도장 가겠대. 거의 개인 과외라고.',
        loss: '다음 선수 나와 주세요! …아, 미안. 너 다시 나와.',
    },
    {
        gym: '물결관',
        name: '하람',
        seal: '물결',
        time: '두 번째 도전',
        members: 5,
        lead: '하람이 휴대폰을 세워 놓고 녹화 버튼을 눌렀다.',
        line: '너 그 전원 출전한 애지? 조회 수 벌써 만이야. 잠깐, 세로로 찍을게.',
        style: '붙자마자 두 번 찬다. 한 걸음 물러서서 두 번째 발을 피하자.',
        win: '네 도장 이름이 뭐라고? 댓글에 자꾸 어디냐고 물어봐.',
        loss: '방금 두 번째 발에 넘어지는 거… 올려도 돼?',
    },
    {
        gym: '솔재관',
        name: '태산',
        seal: '솔재',
        time: '세 번째 도전',
        members: 9,
        lead: '관장님이 태산 뒤에서 블룸태권도 현수막을 펼쳤다.',
        line: '관장님, 한 발만 옆으로요. 제가 물러날 때마다 전화번호가 가려져요.',
        style: '뒤로 빠졌다가 강하게 들어온다. 쫓지 말고 돌아올 때 맞추자.',
        win: '세 번째 도장 찍었어. 전화부터 받아. 아까부터 네 관장님 주머니가 울려.',
        loss: '내가 뒤로 빠질 때마다 따라오면 또 맞아. 현수막은 잘 나왔네.',
    },
    {
        gym: '천하태권도',
        name: '서진',
        seal: '본관',
        time: '본관 생방송',
        members: 16,
        lead: '전국 1위 체인 천하태권도. 총관장 서진이 내 도전장의 인장 세 개를 확인했다.',
        line: '이기면 우리 방송에서 30초 줄게. 지면? 너희 관장님이랑 같이 우리 지점으로 와.',
        style: '빠른 발 사이에 강타를 섞는다. 같은 박자로만 들어가지 말자.',
        win: '마이크 켜졌어. …야, 딴 데 다닌다는 말은 왜 외우고 있어? 네가 이겼잖아!',
        loss: '지점 계약서부터 볼래? 아니면 한 판 더 할래?',
    },
];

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
    #opening;
    #seen = false;
    #hasWebGL;
    constructor(id, start, home) {
        this.#id = id;
        this.#panel = id('tour');
        this.#opening = new TourOpening(id('tour-film'));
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
            else if (this.#page === 'visit') start(this.#selected);
        };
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
        else if (!this.#seen && this.#hasWebGL && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.#playOpening(0);
            return;
        } else this.#visit(0);
        this.#panel.showModal();
        this.#id('tour-action').focus({ preventScroll: true });
    }
    #show(page, tag, title, copy, action) {
        this.#page = page;
        this.#panel.dataset.page = page;
        this.#id('tour-tag').textContent = tag;
        this.#id('tour-roster').textContent = '관원 ' + this.members + '명';
        this.#id('tour-title').textContent = title;
        this.#id('tour-copy').textContent = copy;
        this.#id('tour-action').textContent = action;
        this.#id('tour-recap').hidden = page !== 'visit' || !this.#hasWebGL;
        this.#id('tour-photo').hidden = page !== 'visit' || this.#cleared < 4;
        this.#id('tour-card').scrollTop = 0;
        if (this.#panel.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.#id('tour-art').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 270 });
        }
    }
    #playOpening(index) {
        this.#page = 'opening';
        this.#panel.dataset.page = 'opening';
        this.#id('tour-title').textContent = '도장깨기 오프닝';
        if (!this.#panel.open) this.#panel.showModal();
        this.#opening.play((watched) => {
            if (!watched) this.#hasWebGL = false;
            if (watched && !this.#seen) {
                this.#seen = true;
                this.#persist(this.#cleared);
            }
            this.#visit(index);
            this.#id('tour-action').focus({ preventScroll: true });
        });
    }
    #ending() {
        this.#show(
            'ending',
            '생방송 다음 날',
            '신발장이 모자란다',
            '“블룸태권도입니다!”\n30초 중에 딱 2초 썼다.\n\n“관장님, 이제 도장 안 접어요?”\n“어. 저기 의자 좀 접어 봐. 애들 발 찰 자리가 없어.”',
            '다시 겨루기',
        );
    }
    #visit(index) {
        if (!this.unlocked(index)) return;
        this.#selected = index;
        const rival = RIVALS[index];
        this.#show(
            'visit',
            rival.time + '   /   ' + rival.gym,
            rival.name,
            rival.line,
            index === 3 ? '총관장에게 도전' : '겨루기 시작',
        );
        this.#id('tour-art').dataset.stage = index;
        this.#id('tour-lead').textContent = rival.lead;
        this.#id('tour-style').textContent = rival.style;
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
        this.#opening.stop();
        this.#panel.close();
        const rival = RIVALS[stage];
        this.#id('tour-result').hidden = true;
        this.#id('opponent-name').textContent = rival?.name ?? '상대';
        this.#id('final-name').textContent = rival?.name ?? '상대';
        const call = this.#id('tour-call');
        call.getAnimations().forEach((animation) => animation.cancel());
        call.textContent = rival
            ? (stage === 3 ? '본관' : stage + 1 + '차전') + '  ·  ' + rival.gym + '  /  ' + rival.name
            : '';
    }
    announce() {
        const call = this.#id('tour-call');
        if (!call.textContent || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        call.animate(
            [
                { opacity: 0, transform: 'translate(-50%,8px)' },
                { opacity: 1, transform: 'translate(-50%,0)', offset: 0.15 },
                { opacity: 1, offset: 0.72 },
                { opacity: 0, transform: 'translate(-50%,-6px)' },
            ],
            { duration: 1450 },
        );
    }
    result(stage, winner) {
        const rival = RIVALS[stage],
            won = winner === 'player';
        this.#id('tour-result').hidden = false;
        this.#id('tour-seal').textContent = won ? rival.seal : winner === 'draw' ? '무승부' : '재도전';
        this.#id('tour-seal').dataset.won = won;
        this.#id('tour-reply').textContent =
            rival.name + '  “' + (won ? rival.win : winner === 'draw' ? '동점이네. 한 판 더 하자.' : rival.loss) + '”';
        this.#id('restart-match').textContent = !won
            ? '다시 도전'
            : stage === 3
              ? '생방송 인터뷰'
              : stage === 2
                ? '천하태권도 본관으로'
                : '다음 도장으로';
        const recruitment = this.#id('tour-recruitment');
        recruitment.textContent = '';
        if (won && this.#cleared === stage) {
            this.#seen = true;
            recruitment.textContent = '블룸태권도   ·   관원 ' + this.members + '명 → ' + rival.members + '명';
            this.#cleared = stage + 1;
            this.#menu();
            this.#persist(this.#cleared);
        }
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
