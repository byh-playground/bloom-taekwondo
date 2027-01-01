import { createInviteLink, readInviteLink, InviteSession } from '../../sdk/transport.js';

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
    #session;
    #cancel;
    #friends = false;
    constructor(id, version, start, cancel) {
        this.#id = id;
        this.#version = version;
        this.#session = new InviteSession({
            gameCode: GAME,
            version,
            onReady: (match, signal) => start(this.#invite, match, signal),
            onStatus: (status) => this.update(status),
            onError: (error) => this.#error(error.code),
        });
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
        return !!this.#invite && new URL(this.#invite.url).hash === new URL(url).hash;
    }
    #stop() {
        this.#cancel();
        this.close();
        this.#id('online-start').focus({ preventScroll: true });
    }
    entered() {
        this.#session.complete();
        this.close();
    }
    close() {
        this.#invite = null;
        this.#session.cancel();
        this.#dialog.close();
        this.#id('invite-url').value = '';
    }
    #error(code) {
        this.#invite = null;
        this.#session.cancel();
        this.#id('invite-time').hidden = true;
        this.#id('invite-url').value = '';
        this.#id('invite-tools').hidden = true;
        this.#id('invite-title').textContent = '친구 초대';
        this.#id('invite-status').textContent =
            {
                invalid: '올바른 초대 링크가 아니에요.',
                expired: '만료된 초대예요. 새 링크로 다시 시도해 주세요.',
                version: '게임 버전이 달라요. 두 사람 모두 새로고침한 뒤 다시 초대해 주세요.',
                cancelled: '친구가 초대를 취소했어요.',
                host: '초대방을 열지 못했어요. 연결을 확인하고 다시 시도해 주세요.',
            }[code] ?? '친구와 연결하지 못했어요. 방이 닫혔거나 이미 경기가 시작됐을 수 있어요.';
        this.#id('invite-cancel').textContent = '닫기';
        if (!this.#dialog.open) this.#dialog.showModal();
        this.#id('invite-cancel').focus({ preventScroll: true });
    }
    host(mode) {
        try {
            const url = location.protocol === 'file:' ? PUBLISHED : location.href;
            this.#open(createInviteLink({ url, gameCode: GAME, version: this.#version, mode }), true);
        } catch (error) {
            this.#error(error.code ?? 'host');
        }
    }
    accept(url, initial = false) {
        try {
            const page = new URL(url);
            const link = /^#invite(?:=|$)/.test(page.hash);
            if (!link && (!initial || page.hash)) return;
            const invite = link
                ? readInviteLink({ url, gameCode: GAME, version: this.#version })
                : this.#session.restore(page.protocol === 'file:' ? PUBLISHED : url);
            if (!invite) return;
            if (invite.playerCount !== 2 || !Object.hasOwn(MODES, invite.mode) || invite.map)
                return this.#error('invalid');
            this.#open(invite);
        } catch (error) {
            this.#error(error.code ?? 'invalid');
        }
    }
    #open(invite, share = false) {
        this.#invite = invite;
        const host = invite.role === 'host';
        this.#id('invite-tools').hidden = !host;
        this.#id('invite-title').textContent = MODES[invite.mode] + ' · 친구 대전';
        this.#id('invite-cancel').textContent = host ? '초대 취소' : '입장 취소';
        this.update('waiting');
        const time = this.#id('invite-time');
        time.hidden = false;
        time.textContent =
            new Date(invite.expiresAt).toLocaleTimeString('ko-KR', { hour12: false }) + '까지 입장할 수 있어요.';
        this.#id('invite-note').textContent = '';
        this.#id('invite-share').hidden = !navigator.share;
        this.#id('invite-url').value = host ? invite.url : '';
        this.#dialog.showModal();
        this.#session.begin(invite);
        if (host) {
            const field = this.#id('invite-url');
            field.setSelectionRange(0, 0);
            field.scrollLeft = 0;
            if (share) void this.#share(!matchMedia('(pointer: coarse)').matches);
        }
    }
    async #share(clipboardOnly) {
        const invite = this.#invite;
        if (!invite || invite.role !== 'host') return;
        const name = '블룸 태권도 · ' + MODES[invite.mode];
        try {
            const result = await this.#session.share({
                title: name,
                text: name + ' 같이 한 판 할까요?',
                clipboardOnly,
            });
            if (this.#invite !== invite) return;
            this.#id('invite-note').textContent = {
                copied: '복사했어요. 친구와의 채팅에 붙여넣으세요.',
                shared: '두 사람이 게임 화면에 있으면 시작해요.',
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
        if (status === 'retry-invite') {
            this.#session.retry();
        } else if (status === 'cancelled-invite') {
            this.#error('cancelled');
        } else if (['waiting', 'offline', 'retrying'].includes(status)) {
            this.#id('invite-tools').hidden = invite.role !== 'host';
            this.#id('invite-status').textContent = {
                offline: '인터넷에 연결되면 같은 방에 다시 접속해요.',
                retrying: '같은 초대방에 다시 연결하고 있어요.',
                waiting:
                    invite.role === 'host'
                        ? '링크를 보내고 이 화면으로 돌아오세요.'
                        : '친구가 게임으로 돌아오면 자동으로 시작해요.',
            }[status];
        } else if (status === 'failed' || status === 'disconnected') {
            this.#error(Date.now() >= invite.expiresAt ? 'expired' : invite.role === 'host' ? 'host' : 'join');
        } else if (status === 'connected') {
            this.#id('invite-tools').hidden = true;
            this.#id('invite-status').textContent = '두 선수가 준비되면 바로 시작해요.';
        }
    }
}
