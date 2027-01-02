import { bindSimulationPacketTransport } from '../../../sdk/simulation-host.js';
import { roundTransport } from '../../shared/round-transport.js';
import { connectOneToOneMatch, InviteSession, createInviteLink, readInviteLink } from '../../../sdk/transport.js';
/* global GAME_VERSION */
const queue = { gameCode: 'taekwondo', version: GAME_VERSION };
const endpoint = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
const encode = new TextEncoder(),
    decode = new TextDecoder();
export class Duel {
    round = 0;
    constructor(view) {
        this.view = view;
        this.selectMode('sword');
    }
    selectMode(mode) {
        this.close();
        this.queue = { ...queue, mode };
        const view = this.view;
        this.invite = new InviteSession({
            ...this.queue,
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
        this.link?.close();
        this.link = null;
        this.invite?.cancel();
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
            const { room } = await connectOneToOneMatch({ ...this.queue, url: endpoint, signal: request.signal });
            if (this.request !== request) return room.close();
            this.view.wait('상대와 연결 중');
            await room.opened;
            if (this.request !== request) return room.close();
            this.attach(room);
        } catch {
            if (this.request === request) this.fail();
        }
    }
    inviteMode(url) {
        try {
            const link = readInviteLink({ ...queue, url });
            return link?.mode === 'sword-ring' ? 'sword-ring' : 'sword';
        } catch {
            return 'sword';
        }
    }
    friend(join) {
        this.close();
        try {
            const url =
                location.protocol === 'file:'
                    ? 'https://byh-playground.github.io/bloom-taekwondo/sword/'
                    : location.href;
            const invite = (join ? readInviteLink : createInviteLink)({ ...this.queue, url });
            if (!invite || invite.mode !== this.queue.mode || invite.playerCount !== 2) throw Error('invite');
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
    send(type) {
        if (this.room?.state !== 'open') return;
        const bytes = encode.encode(JSON.stringify([this.round, type]));
        if (!this.room.app.send(bytes)) this.fail();
    }
    start(round) {
        this.round = round;
        this.mine = this.theirs = this.finished = false;
        this.link?.close();
        const id = this.queue.mode + ':' + round;
        this.view.start(this.guest ? 'guest' : 'host', id, this.room.peerConnection, round);
        this.link = bindSimulationPacketTransport({
            id,
            transport: roundTransport(this.room.transport, round),
            post: (message) => this.view.packet(message),
            onError: () => this.fail(),
        });
    }
    receive([round, type]) {
        if (type === 'ready') {
            // A disconnect may have lost the host's first begin packet.
            if (!this.guest && this.round > 1 && round === this.round - 1) this.send('begin');
            this.send('ack');

            if (this.mine) this.send('again');
        }
        if (type === 'ack' || type === 'ready') {
            if (type === 'ack') clearInterval(this.timer);
            if (!this.round) this.start(1);
            else if (this.interrupted) {
                this.interrupted = false;

                this.view.suspend(false);
                if (this.mine) this.send('again');
            }
            return;
        }
        if (type === 'begin' && this.guest && this.mine && round === this.round + 1) return this.start(round);
        if (!this.round || round !== this.round) return;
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
}
