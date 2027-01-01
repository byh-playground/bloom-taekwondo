import { connectOneToOneMatch, InviteSession, createInviteLink, readInviteLink } from '../../../sdk/transport.js';
/* global GAME_VERSION */
const queue = { gameCode: 'taekwondo', mode: 'sword', version: GAME_VERSION };
const endpoint = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
const encode = new TextEncoder(),
    decode = new TextDecoder();
export class Duel {
    round = 0;
    constructor(view) {
        this.view = view;
        this.invite = new InviteSession({
            ...queue,
            onReady: ({ room }) => {
                this.invite.complete();
                this.attach(room);
            },
            onError: () => this.fail(),
            onStatus: (s) => {
                if (s === 'retrying') view.wait('초대 연결을 다시 시도하고 있어요');
            },
        });
    }
    close() {
        clearInterval(this.timer);
        this.invite.cancel();
        const room = this.room;
        this.room = null;
        this.request?.abort();
        this.request = null;
        room?.close();
        this.round = 0;
        this.mine = this.theirs = this.finished = this.interrupted = false;
    }
    fail() {
        this.close();
        this.view.lost();
    }
    async search() {
        this.close();
        const request = (this.request = new AbortController());
        this.view.wait('상대를 찾고 있어요');
        try {
            const { room } = await connectOneToOneMatch({ ...queue, url: endpoint, signal: request.signal });
            if (this.request !== request) return room.close();
            this.view.wait('상대와 연결 중');
            await room.opened;
            if (this.request !== request) return room.close();
            this.attach(room);
        } catch {
            if (this.request === request) this.fail();
        }
    }
    friend(join) {
        this.close();
        try {
            const url =
                location.protocol === 'file:'
                    ? 'https://byh-playground.github.io/bloom-taekwondo/sword/'
                    : location.href;
            const invite = (join ? readInviteLink : createInviteLink)({ ...queue, url });
            if (!invite || invite.mode !== queue.mode || invite.playerCount !== 2) throw Error('invite');
            this.view.wait(join ? '친구와 연결 중' : '친구에게 초대 링크를 보내세요', join ? '' : invite.url);
            this.invite.begin(invite);
        } catch {
            this.fail();
        }
    }
    attach(room) {
        this.room = room;
        this.guest = room.role === 'join';
        room.app.subscribe((bytes) => {
            if (this.room !== room) return;
            try {
                this.receive(JSON.parse(decode.decode(bytes)));
            } catch {
                this.fail();
            }
        });
        room.subscribe((e) => {
            if (this.room !== room || e.type !== 'state') return;
            if (['failed', 'closed'].includes(e.state)) return this.fail();
            if (e.state === 'interrupted') {
                this.interrupted = true;
                this.view.suspend(true);
            }
            if (e.state === 'open' && this.interrupted) this.sync();
        });
        this.sync();
    }
    sync() {
        clearInterval(this.timer);
        const hello = () => this.send('ready');
        this.timer = setInterval(hello, 400);
        hello();
    }
    send(type, value) {
        if (this.room?.state !== 'open') return;
        const bytes = encode.encode(JSON.stringify([this.round, type, value]));
        if (!this.room.app.send(bytes)) this.fail();
    }
    start(round) {
        this.round = round;
        this.mine = this.theirs = this.finished = false;
        this.view.start(this.guest ? 'guest' : 'host');
    }
    receive([round, type, value]) {
        if (type === 'ready') {
            // A disconnect may have lost the host's first begin packet.
            if (!this.guest && this.round > 1 && round === this.round - 1) this.send('begin');
            this.send('ack');
            if (this.round && !this.guest && !this.interrupted) this.view.resync();
            if (this.mine) this.send('again');
        }
        if (type === 'ack' || type === 'ready') {
            if (type === 'ack') clearInterval(this.timer);
            if (!this.round) this.start(1);
            else if (this.interrupted) {
                this.interrupted = false;
                if (!this.guest) this.view.resync();
                this.view.suspend(false);
                if (this.mine) this.send('again');
            }
            return;
        }
        if (type === 'begin' && this.guest && this.mine && round === this.round + 1) return this.start(round);
        if (!this.round || round !== this.round) return;
        if (type === 'input' && !this.guest && !this.finished && ['move', 'blade'].includes(value?.type))
            this.view.input(value);
        if (type === 'frame' && this.guest && !this.finished) this.view.frame(value);
        if (type === 'again') {
            this.theirs = true;
            this.agree();
        }
    }
    agree() {
        if (!this.mine || !this.theirs || this.guest || !this.finished) return;
        this.start(this.round + 1);
        this.send('begin');
    }
    again() {
        if (!this.finished) return;
        this.mine = true;
        this.send('again');
        this.agree();
    }
    publish(frame) {
        if (this.interrupted || !this.round || this.guest) return;
        if (
            !frame.ended &&
            this.room.app.bufferedAmount > 65536 &&
            ![frame.cut, ...frame.wounds].some((w) => w?.recipe)
        )
            return;
        this.send('frame', frame);
    }
}
