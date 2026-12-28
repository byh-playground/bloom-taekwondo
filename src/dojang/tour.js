import { createSave, localStorageAdapter } from '../../sdk/save.js';

const RIVALS = [
    {
        gym: '해뜰관',
        name: '민재',
        seal: '해뜰',
        time: '금요일 아침',
        lead: '민재가 출석부 옆에서 인주를 꺼냈다.',
        line: '네가 이기면 우리 애들 다 데려갈게. 근데 안경 좀 닦고. 아침부터 김이 서려서.',
        style: '한 발씩 끊어 찬다. 발을 내리는 순간을 노려 보자.',
        win: '자, 첫 도장. 종이 접지 마. 아직 안 말랐어.',
        loss: '자꾸 먼저 들어오네. 이번엔 내가 먼저 차 볼까?',
    },
    {
        gym: '물결관',
        name: '하람',
        seal: '물결',
        time: '금요일 낮',
        lead: '하람이 초대장 귀퉁이에 묻은 빨간 잉크를 문질렀다.',
        line: '민재 벌써 졌어? 난 안 봐준다. 첫 발 막았다고 멈추지 마.',
        style: '붙자마자 두 번 찬다. 한 걸음 물러서서 두 번째 발을 피하자.',
        win: '내 두 번째 발까지 봤네. 내일 간식은 내가 사 갈게.',
        loss: '거 봐, 두 번째 발. 이번엔 안 멈출 거지?',
    },
    {
        gym: '솔재관',
        name: '태산',
        seal: '솔재',
        time: '금요일 해 질 녘',
        lead: '태산이 초대장의 빈칸을 손가락으로 짚었다.',
        line: '나도 거기서 처음 띠를 맸어. 마지막 판이면 더더욱 제대로 하자.',
        style: '뒤로 빠졌다가 강하게 들어온다. 쫓지 말고 돌아올 때 맞추자.',
        win: '여기, 마지막 칸에 찍었다. 매트 옮길 때 나 불러.',
        loss: '내가 물러날 때 따라오더라. 그래서 거기다 찼어.',
    },
    {
        gym: '우리 도장',
        name: '서진',
        seal: '결승',
        time: '토요일 저녁',
        lead: '짐을 다 뺀 줄 알았는데, 옛 단짝 서진이 매트를 펴고 있다.',
        line: '우리 처음 붙었을 때 기억나? 둘 다 넘어져서 관장님이 무승부랬잖아. 오늘은 끝장보자.',
        style: '빠른 발 사이에 강타를 섞는다. 같은 박자로만 들어가지 말자.',
        win: '거기, 카메라 좀 잡아 줘! 이 매트 말기 전에 다 같이 한 장 찍자.',
        loss: '나도 그때보다 좀 늘었지? 이삿차 올 때까진 시간 있어.',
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
    constructor(id, start, home) {
        this.#id = id;
        this.#panel = id('tour');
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
            if (this.#page === 'opening') this.#visit(Math.min(3, this.#cleared));
            else if (this.#page === 'ending') this.#visit(0);
            else if (this.#page === 'visit') start(this.#selected);
        };
        id('tour-recap').onclick = () => this.#story('opening');
        id('tour-photo').onclick = () => this.#story('ending');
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
    #menu() {
        this.#id('tour-progress').textContent =
            this.#cleared === 4
                ? '완주'
                : this.#cleared === 3
                  ? '결승'
                  : this.#cleared
                    ? this.#cleared + ' / 3'
                    : '시작';
    }
    unlocked(index) {
        return Number.isInteger(index) && index >= 0 && index < RIVALS.length && index <= this.#cleared;
    }
    async open(next) {
        const generation = ++this.#generation;
        await this.#ready;
        if (generation !== this.#generation) return;
        if (this.unlocked(next)) this.#visit(next);
        else if (this.#cleared === 4) this.#story('ending');
        else if (this.#cleared) this.#visit(this.#cleared);
        else this.#story('opening');
        this.#panel.showModal();
        this.#id('tour-action').focus({ preventScroll: true });
    }
    #show(page, tag, title, copy, action) {
        this.#page = page;
        this.#panel.dataset.page = page;
        this.#id('tour-tag').textContent = tag;
        this.#id('tour-title').textContent = title;
        this.#id('tour-copy').textContent = copy;
        this.#id('tour-action').textContent = action;
        this.#id('tour-recap').hidden = page !== 'visit';
        this.#id('tour-photo').hidden = page !== 'visit' || this.#cleared < 4;
        this.#id('tour-card').scrollTop = 0;
        if (this.#panel.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.#id('tour-art').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 270 });
        }
    }
    #story(page) {
        if (page === 'opening')
            this.#show(
                page,
                '도장깨기   /   목요일 저녁',
                '마지막 매트 한 장',
                '일요일이면 우리 도장이 이사 간다. 작년 우승자 서진이와 마지막으로 한 판만 더 붙고 싶다. 둘이 처음 겨뤘던 이 매트에서.\n\n교류전 결승은 도전자가 장소를 고른다. 세 체육관의 대표를 이기고 초대장에 인장 세 개를 받아 오자.',
                this.#cleared ? '초대장 보기' : '첫 도장으로',
            );
        else
            this.#show(
                page,
                '도장깨기   /   결승 승리',
                '한 장 더 찍자!',
                '“잠깐, 민재 안경에 또 김 꼈어!”\n\n하람이 셔터를 한 번 더 눌렀다. 태산이랑 서진이가 매트를 마저 말았다. 새 도장에 제일 먼저 걸 사진이 생겼다.',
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
            index === 3 ? '결승 시작' : '겨루기 시작',
        );
        this.#id('tour-art').dataset.stage = index;
        this.#id('tour-lead').textContent = rival.lead;
        this.#id('tour-style').textContent = rival.style;
        this.#id('tour-count').textContent =
            this.#cleared >= 3 ? '결승 장소  ·  우리 도장' : '교류전 초대장  ·  인장 ' + this.#cleared + ' / 3';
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
        this.#panel.close();
        const rival = RIVALS[stage];
        this.#id('tour-result').hidden = true;
        this.#id('opponent-name').textContent = rival?.name ?? '상대';
        this.#id('final-name').textContent = rival?.name ?? '상대';
        const call = this.#id('tour-call');
        call.getAnimations().forEach((animation) => animation.cancel());
        call.textContent = rival
            ? (stage === 3 ? '결승' : stage + 1 + '차전') + '  ·  ' + rival.gym + '  /  ' + rival.name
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
              ? '기념사진 보기'
              : stage === 2
                ? '우리 도장으로'
                : '다음 도장으로';
        if (won && this.#cleared === stage) {
            this.#cleared = stage + 1;
            this.#menu();
            this.#persist(this.#cleared);
        }
    }
    async #persist(cleared) {
        if (!this.#save) return;
        const advance = (draft) => {
            draft.cleared = Math.max(draft.cleared, cleared);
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
