import { bindSimulationPacketTransport } from '../../../sdk/simulation-host.js';
import { roundTransport } from '../../shared/round-transport.js';
import {
    checkOneToOneQueue,
    connectOneToOneMatch,
    InviteSession,
    createInviteLink,
    readInviteLink,
} from '../../../sdk/transport.js';

/* global GAME_VERSION */
const queue = { gameCode: 'taekwondo', mode: 'judo', version: GAME_VERSION };
const endpoint = 'wss://bloom-matchmaking.byh-playground.workers.dev/matchmaking';
const published = 'https://byh-playground.github.io/bloom-taekwondo/judo/';
const encode = new TextEncoder();
const decode = new TextDecoder();

// Matchmaking and invites hand off to the same WebRTC room. Its reliable
// channel keeps round negotiation out of the rollback input stream.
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
            onStatus: (status) => {
                if (status === 'retrying') view.wait('초대 연결을 다시 시도하고 있어요', this.shareUrl);
                if (status === 'offline') view.wait('네트워크 연결을 기다리고 있어요', this.shareUrl);
            },
        });
    }
    status(signal) {
        return checkOneToOneQueue({ ...queue, url: endpoint, signal });
    }
    close() {
        clearInterval(this.timer);
        this.link?.close();
        this.link = null;
        this.invite.cancel();
        this.shareUrl = '';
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
    get url() {
        return location.protocol === 'file:' ? published : location.href;
    }
    restore() {
        try {
            const invite = this.invite.restore(this.url);
            if (!invite) return false;
            this.waitInvite(invite);
        } catch {
            this.fail();
        }
        return true;
    }
    friend(join) {
        this.close();
        try {
            const invite = (join ? readInviteLink : createInviteLink)({ ...queue, url: this.url });
            this.waitInvite(invite);
        } catch {
            this.fail();
        }
    }
    waitInvite(invite) {
        if (!invite || invite.mode !== queue.mode || invite.playerCount !== 2 || invite.map) throw Error('invite');
        this.shareUrl = invite.role === 'host' ? invite.url : '';
        this.view.wait(this.shareUrl ? '친구에게 초대 링크를 보내세요' : '친구와 연결 중', this.shareUrl);
        this.invite.begin(invite);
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
        if (!this.room.app.send(encode.encode(JSON.stringify([this.round, type])))) this.fail();
    }
    start(round) {
        this.round = round;
        this.mine = this.theirs = this.finished = false;
        this.link?.close();
        const id = 'judo:' + round;
        this.view.start(this.guest ? 'guest' : 'host', id);
        this.link = bindSimulationPacketTransport({
            id,
            transport: roundTransport(this.room.transport, round),
            post: (message) => this.view.packet(message),
            onError: () => this.fail(),
        });
    }
    receive([round, type]) {
        if (type === 'ready') {
            // A reconnect may have dropped the host's previous begin.
            if (!this.guest && this.round > 1 && round === this.round - 1) this.send('begin');
            this.send('ack');
            if (this.mine) this.send('again');
        }
        if (type === 'ack' || type === 'ready') {
            if (type === 'ack') clearInterval(this.timer);
            if (!this.room) return;
            if (!this.round) this.start(1);
            else if (this.interrupted) {
                this.interrupted = false;
                this.view.suspend(false);
                if (this.mine) this.send('again');
            }
            return;
        }
        if (type === 'begin' && this.guest && this.mine && round === this.round + 1) return this.start(round);
        if (type === 'again' && this.round && round === this.round) {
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
