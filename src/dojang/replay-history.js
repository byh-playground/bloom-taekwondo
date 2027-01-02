import { DojangFrameCodec } from './frame-codec.js';

// At most 60 regular samples per second plus exact substep contacts. Five
// seconds cover the approach, a two-second slide and the 1.5s ending.
const CAPACITY = 320;
const SLIDE_SECONDS = 2;
const radius = ([x, , z]) => Math.hypot(x, z);

// A local display cache. Never checkpoint it, hash it, or send it to a peer.
export class ReplayHistory {
    #poses = new Uint8Array(CAPACITY * DojangFrameCodec.bytes);
    #rows = new Array(CAPACITY);
    #end = 0;
    #start = 0;
    #at(index) {
        return index >= this.#start && index < this.#end ? this.#rows[index % CAPACITY] : null;
    }
    #slot(index) {
        const offset = (index % CAPACITY) * DojangFrameCodec.bytes;
        return this.#poses.subarray(offset, offset + DojangFrameCodec.bytes);
    }
    rewind(clock) {
        // Rollback restores the original athlete clock, including ending time.
        while (this.#at(this.#end - 1)?.clock > clock) this.#end--;
    }
    // A kick record is mutated on hit. Keep the extension at each sample
    // separate from the one-shot hit data so the wind-up can't flash early.
    static #motion(body, contact) {
        const { phase, hits, last, recovery, stepId, groundedFall, airborne } = body;
        const motion = {
            phase,
            hits,
            recovery,
            stepId,
            groundedFall,
            airborne,
            poise: { broken: !!body.poise?.broken },
        };
        if (last && (phase || contact)) {
            const { id, side, kind, technique, label, hit, air } = last;
            motion.last = { id, side, kind, technique, label, hit, air };
            if (contact) {
                const { incoming, speed, counter, head } = last;
                Object.assign(motion.last, {
                    impact: contact,
                    incoming: incoming && { ...incoming },
                    speed,
                    counter,
                    head,
                });
            }
        }
        return motion;
    }
    capture(frame) {
        if (!this.#poses) return;
        const { clock, match, opponent } = frame;
        const previous = this.#at(this.#end - 1);
        if (previous && clock <= previous.clock) return;
        const contact = (body, health, before) => {
            if (!(health < before) || !body.last?.hit || !body.last.impact) return null;
            const { x, y, z } = body.last.impact;
            return { x, y, z };
        };
        const { playerHealth, opponentHealth, phase, ring } = match;
        const player = contact(frame, opponentHealth, previous?.match.opponentHealth);
        const other = contact(opponent, playerHealth, previous?.match.playerHealth);
        DojangFrameCodec.write(this.#slot(this.#end), 0, frame);
        this.#rows[this.#end % CAPACITY] = {
            clock,
            match: { playerHealth, opponentHealth, phase, ring },
            player,
            opponent: other,
            ownMotion: ReplayHistory.#motion(frame, player),
            otherMotion: ReplayHistory.#motion(opponent, other),
        };
        this.#end++;
        this.#start = Math.max(this.#start, this.#end - CAPACITY);
    }
    #pose(index) {
        const { clock, match, ownMotion, otherMotion } = this.#at(index);
        const { bodies } = DojangFrameCodec.read(this.#slot(index));
        return {
            ...bodies[0],
            clock,
            match,
            ...ownMotion,
            opponent: { ...bodies[1], clock, ...otherMotion },
        };
    }
    static ringSlide(frames, attacker) {
        const victim = (f) => (attacker === 'player' ? f.opponent : f);
        const edge = frames[0].match.ring.radius;
        let peak = radius(victim(frames[0]).root);
        if (peak > edge) return false;
        let lastPush = frames[0].clock;
        let down = false;
        let crossed = false;
        for (const f of frames) {
            const body = victim(f);
            const distance = radius(body.root);
            if (crossed) {
                if (distance <= edge) return false;
                continue;
            }
            if (body.stepId !== victim(frames[0]).stepId) return false;
            if (body.recovery) down = true;
            else if (down) return false;
            if (distance > edge) {
                crossed = true;
                continue;
            }
            // Reject a retreat back to safety, or a settled athlete walking
            // off later. Allow a grounded ragdoll to continue sliding slowly.
            if (distance < peak - 0.12) return false;
            if (distance >= peak + 0.035) {
                peak = distance;
                lastPush = f.clock;
            }
            if (!down && f.clock - lastPush > 0.22) return false;
        }
        return crossed;
    }
    // Consume only after confirmation. A predicted result can still roll back.
    take(match) {
        const clip = this.clip(match);
        this.#poses = null;
        this.#rows = [];
        this.#start = this.#end;
        return clip;
    }
    clip({ reason, winner }) {
        if (!['player', 'opponent'].includes(winner) || !['ring', 'ko'].includes(reason)) return null;
        const ring = reason === 'ring';
        let end = this.#end - 1;
        while (this.#at(end) && this.#at(end).match.phase !== 'fighting') end--;
        const finish = this.#at(++end)?.clock;
        if (!Number.isFinite(finish)) return null;
        let index = end;
        while (ring && this.#at(index) && !this.#at(index)[winner]) index--;
        const row = this.#at(index);
        if (!row?.[winner] || finish - row.clock > SLIDE_SECONDS) return null;
        const victimHealth = winner === 'player' ? row.match.opponentHealth : row.match.playerHealth;
        if (!ring && victimHealth !== 0) return null;
        const hit = row.clock;
        let start = index;
        while (this.#at(start - 1)?.clock >= hit - 0.75) start--;
        if (hit - this.#at(start).clock < 0.12) return null;
        const frames = [];
        for (let i = start; i < this.#end && (ring || this.#at(i).clock <= finish + 1.1); i++) {
            const pose = this.#pose(i);
            if (frames.length && pose.clock - frames.at(-1).clock > 0.06) return null;
            frames.push(pose);
        }
        if (frames.at(-1).clock < finish + 0.25) return null;
        if (ring && !ReplayHistory.ringSlide(frames.slice(index - start, end - start + 1), winner)) return null;
        return { frames, hit, finish, attacker: winner, impact: row[winner], ring };
    }
}
