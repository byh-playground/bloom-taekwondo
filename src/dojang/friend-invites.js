import { createInviteLink, readInviteLink, shareInvite } from '../../sdk/transport.js';

const MODES = { sparring: '기본 겨루기', ring: '장외전' };
const GAME = 'taekwondo';
const PUBLISHED = 'https://byh-playground.github.io/bloom-taekwondo/';

// The link supplies the court and the room. Only a deliberate press by the
// host can invoke the system share sheet or write to the clipboard.
export class FriendInvites {
    #id;
    #invite;
    #version;
    #dialog;
    #start;
    #cancel;
    #friends = false;
    constructor(id, version, start, cancel) {
        this.#id = id;
        this.#version = version;
        this.#start = start;
        this.#cancel = cancel;
        this.#dialog = id('invite-room');
        id('invite-public').onclick = () => this.select(false);
        id('invite-friends').onclick = () => this.select(true);
        id('invite-copy').onclick = () => this.#share(true);
        id('invite-share').onclick = () => this.#share(false);
        id('invite-url').onclick = (event) => event.target.select();
        id('invite-cancel').onclick = () => this.#stop();
        this.#dialog.oncancel = (event) => {
            event.preventDefault();
            this.#stop();
        };
    }
    select(friends) {
        this.#friends = friends;
        this.#id('invite-public').setAttribute('aria-pressed', String(!friends));
        this.#id('invite-friends').setAttribute('aria-pressed', String(friends));
    }
    get open() {
        return this.#dialog.open;
    }
    get friends() {
        return this.#friends;
    }
    owns(url) {
        return this.#invite?.url === url;
    }
    #stop() {
        this.close();
        this.#cancel();
        this.#id('online-start').focus({ preventScroll: true });
    }
    close() {
        this.#invite = null;
        this.#dialog.close();
        this.#id('invite-url').value = '';
    }
    #error(code) {
        this.#invite = null;
        this.#id('invite-url').value = '';
        this.#id('invite-tools').hidden = true;
        this.#id('invite-title').textContent = '친구 초대';
        this.#id('invite-status').textContent =
            {
                invalid: '올바른 초대 링크가 아니에요.',
                expired: '만료된 초대예요. 새 링크로 다시 시도해 주세요.',
                version: '게임 버전이 달라요. 두 사람 모두 새로고침한 뒤 다시 초대해 주세요.',
                offline: '인터넷에 연결한 뒤 링크를 다시 열어 주세요.',
                host: '초대방을 열지 못했어요. 연결을 확인하고 다시 시도해 주세요.',
            }[code] ?? '친구와 연결하지 못했어요. 방이 닫혔거나 이미 경기가 시작됐을 수 있어요.';
        this.#id('invite-cancel').textContent = '닫기';
        if (!this.#dialog.open) this.#dialog.showModal();
        this.#id('invite-cancel').focus({ preventScroll: true });
    }
    host(mode) {
        try {
            const url = location.protocol === 'file:' ? PUBLISHED : location.href;
            this.#open(createInviteLink({ url, gameCode: GAME, version: this.#version, mode }));
        } catch (error) {
            this.#error(error.code ?? 'host');
        }
    }
    accept(url) {
        if (!/^#invite(?:=|$)/.test(new URL(url).hash)) return;
        try {
            const invite = readInviteLink({ url, gameCode: GAME, version: this.#version });
            if (!invite || !Object.hasOwn(MODES, invite.mode) || invite.map) return this.#error('invalid');
            if (!navigator.onLine) return this.#error('offline');
            this.#open(invite);
        } catch (error) {
            this.#error(error.code ?? 'invalid');
        }
    }
    #open(invite) {
        this.#invite = invite;
        const host = invite.role === 'host';
        this.#id('invite-tools').hidden = !host;
        this.#id('invite-title').textContent = MODES[invite.mode] + ' · 친구 대전';
        this.#id('invite-cancel').textContent = host ? '초대 취소' : '입장 취소';
        this.#id('invite-status').textContent = host
            ? '링크를 보낸 뒤 이 화면으로 돌아오세요.'
            : '친구의 초대방에 들어가는 중…';
        this.#id('invite-note').textContent = '';
        this.#id('invite-share').hidden = !navigator.share;
        this.#id('invite-url').value = host ? invite.url : '';
        this.#dialog.showModal();
        if (host) {
            const field = this.#id('invite-url');
            field.setSelectionRange(0, 0);
            field.scrollLeft = 0;
            void this.#share(!matchMedia('(pointer: coarse)').matches);
        }
        this.#start(invite);
    }
    async #share(clipboardOnly) {
        const invite = this.#invite;
        if (!invite || invite.role !== 'host') return;
        const name = '블룸 태권도 · ' + MODES[invite.mode];
        try {
            const result = await shareInvite({
                invite,
                title: name,
                text: name + ' 같이 한 판 할까요?',
                clipboardOnly,
            });
            if (this.#invite !== invite) return;
            this.#id('invite-note').textContent = {
                copied: '복사했어요. 친구와의 채팅에 붙여넣으세요.',
                shared: '친구가 링크를 열면 바로 시작해요.',
                cancelled: '다시 공유하거나 링크를 복사할 수 있어요.',
                manual: '링크를 길게 누르거나 직접 복사해 주세요.',
            }[result];
            if (result === 'manual') this.#id('invite-url').select();
        } catch (error) {
            if (this.#invite !== invite) return;
            this.#cancel();
            this.#error(error.code);
        }
    }
    update(status) {
        const invite = this.#invite;
        if (!invite) return;
        if (status === 'failed' || status === 'disconnected') {
            this.#error(Date.now() >= invite.expiresAt ? 'expired' : invite.role === 'host' ? 'host' : 'join');
        } else if (status === 'connected') {
            this.#id('invite-tools').hidden = true;
            this.#id('invite-status').textContent = '두 선수가 준비되면 바로 시작해요.';
        }
    }
}
