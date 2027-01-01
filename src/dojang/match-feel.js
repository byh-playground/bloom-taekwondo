import { BoardCues } from './board-effects.js';
import { Quaternion, Vector3 } from 'three';
import { CameraFeel } from '../../sdk/camera-feel.js';
import { StrikeEffects } from './strike-effects.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

// Values in ms, except for normalized camera and light strengths. A single
// row wins even if a counter both breaks the guard and ends the match.
const RESPONSE = {
    light: { holdMs: 34, blinkMs: 55, weight: 0.36, light: 0.68 },
    heavy: { holdMs: 58, blinkMs: 75, weight: 0.66, light: 0.91 },
    counter: { holdMs: 68, blinkMs: 80, weight: 0.76, light: 0.94 },
    broken: { holdMs: 78, blinkMs: 90, weight: 0.88, light: 1 },
    ko: { holdMs: 92, blinkMs: 98, weight: 1, light: 1 },
};
const RELEASE_MS = 48;

// Both confirmation paths carry the same monotonically increasing hit count.
// One cursor per scoring athlete feeds the face, particle and sound together.
class FighterCues {
    #hits = 0;
    #id = 0;
    #contact = -Infinity;
    #jump = 0;
    #landed = 0;
    #falling = false;
    #lastPush = Infinity;
    #step = 0;
    #x;
    #z;
    #broken = false;
    kind;
    age = Infinity;
    glow = 0;
    head = false;
    point;
    #blinkMs = 1;
    #peak = 0;
    contact(attacker, target, clock, ko, red) {
        const last = attacker.last;
        if (!target?.broken) this.#broken = false;
        if (!(attacker.hits > this.#hits) || !last?.impact || !last.hit) return null;
        this.#hits = attacker.hits;
        const broken = !!target?.broken && !this.#broken;
        const response = ko
            ? RESPONSE.ko
            : broken
              ? RESPONSE.broken
              : last.counter
                ? RESPONSE.counter
                : last.kind === 'heavy' || last.air
                  ? RESPONSE.heavy
                  : RESPONSE.light;
        this.#id = Math.max(this.#id, last.id);
        this.#broken = !!target?.broken;
        return {
            ...response,
            clock,
            id: last.id,
            kind: last.kind,
            point: last.impact,
            speed: last.speed,
            incoming: last.incoming,
            counter: last.counter,
            head: last.head,
            technique: last.technique,
            air: last.air,
            broken,
            ko,
            red,
        };
    }
    clearFlash() {
        this.#contact = -Infinity;
        this.glow = 0;
    }
    flash(hit) {
        this.#contact = hit.clock;
        this.kind = hit.kind;
        this.head = !!hit.head;
        this.point = hit.point;
        this.#blinkMs = hit.blinkMs;
        this.#peak = Math.max(this.glow, hit.light * (0.83 + 0.17 * hit.power));
    }
    paint(body, clock, sound, pan, reduced) {
        this.age = Math.max(0, clock - this.#contact);
        this.glow = reduced ? 0 : this.#peak * Math.max(0, 1 - (this.age * 1000) / this.#blinkMs) ** 1.5;
        const attack = body.last;
        // Start at extension, after the chamber. The swish peaks just ahead of contact.
        if (attack && attack.id > this.#id && body.phase >= 0.28 && !attack.hit) {
            this.#id = attack.id;
            if (body.phase < 0.65)
                sound.play(attack.kind === 'heavy' ? 'whip' : 'swish', attack.air ? 0.93 : 0.74, pan);
        }
        if (body.airCount > this.#jump) {
            this.#jump = body.airCount;
            if (body.airborne) sound.play('jump', 0.73, pan);
        }
        if (!body.airborne && this.#jump > this.#landed) {
            this.#landed = this.#jump;
            if (!body.recovery) sound.play('land', 0.83, pan);
        }
        if (body.sincePush < this.#lastPush && body.sincePush < 0.18) sound.play('pad', 0.8, pan);
        this.#lastPush = body.sincePush;
        if (body.groundedFall && !this.#falling) sound.play('fall', 0.96, pan);
        this.#falling = !!body.groundedFall;
        const [x, , z] = body.root;
        if (this.#x !== undefined && !body.phase && !body.recovery && !body.airborne && !body.demo) {
            const d = Math.hypot(x - this.#x, z - this.#z);
            if (d < 0.38) this.#step += d;
            if (this.#step > 0.55) {
                this.#step = 0;
                sound.play('step', 0.46, pan);
            }
        } else this.#step = 0;
        this.#x = x;
        this.#z = z;
    }
}

// Keep only the contact pose. The simulation, clock, input and HUD keep advancing.
// Rejoin the live pose over a few frames rather than skipping to the end of the kick.
class ContactPose {
    #origin = Array.from({ length: 15 }, () => [new Vector3(), new Quaternion()]);
    #shown = Array.from({ length: 15 }, () => [new Vector3(), new Quaternion()]);
    #target = new Quaternion();
    #root = new Vector3();
    #bag = new Vector3();
    #shownRoot = [0, 0, 0];
    #shownBag = new Vector3();
    #captured = false;
    reset() {
        this.#captured = false;
    }
    sample(body, blend, contact = body) {
        if (!this.#captured) {
            this.#root.fromArray(contact.root);
            this.#bag.copy(contact.bag);
        }
        for (let i = 0; i < body.parts.length; i++) {
            const [p, q] = body.parts[i];
            const [start, rotation] = this.#origin[i];
            if (!this.#captured) {
                start.copy(contact.parts[i][0]);
                rotation.copy(contact.parts[i][1]);
            }
            const [out, orientation] = this.#shown[i];
            out.copy(start).lerp(p, blend);
            orientation.copy(rotation).slerp(this.#target.copy(q), blend);
        }
        this.#captured = true;
        this.#root.toArray(this.#shownRoot);
        for (let i = 0; i < 3; i++) this.#shownRoot[i] += (body.root[i] - this.#shownRoot[i]) * blend;
        this.#shownBag.copy(this.#bag).lerp(body.bag, blend);
        return { ...body, parts: this.#shown, root: this.#shownRoot, bag: this.#shownBag };
    }
}

export class MatchFeel {
    blue = new FighterCues();
    red = new FighterCues();
    #boards = new BoardCues();
    #arcadeStage = 1;
    #sound;
    #effects;
    #scene;
    #motion;
    #camera = new CameraFeel({
        maxOffsetX: 7,
        maxOffsetY: 5,
        maxRotation: 0,
        frequencyHz: 29,
        decayPerSecond: 3.9,
        punchStiffness: 385,
        punchDamping: 25,
    });
    #view = {};
    #clock;
    #projected = {};
    #started = false;
    #kickAt = -Infinity;
    #kickX = 0;
    #kickY = 0;
    #hold = 0;
    #pending;
    #contactPose;
    #ownPose = new ContactPose();
    #otherPose = new ContactPose();
    #finished = false;
    #ringCall = false;
    constructor(scene, canvas, sound, motion) {
        this.#sound = sound;
        this.#motion = motion;
        this.#scene = scene;
        this.#effects = new StrikeEffects(canvas, scene);
    }
    #pan(p) {
        this.#scene.worldToScreenInto(p.x, p.y, p.z, this.#projected);
        return ((2 * this.#projected.x) / this.#scene.width - 1) * 0.65;
    }
    confirmed(frame, clock, away, decider) {
        if (frame.boards) {
            const last = frame.boards.last;
            if (!last || !this.#boards.contact(last, this.#sound, this.#pan(last.point))) return;
            // A board resists the foot. Keep its first contact crisp while later
            // fractures and the player's actual motion proceed on the shared clock.
            if (!this.#motion.matches) {
                const speed = clamp((frame.last?.speed ?? 4) / 8, 0, 1);
                const weight = 0.29 + speed * 0.29;
                this.#recoil(clock, frame.last?.incoming, weight, speed, 19 + 20 * speed);
            }
            return;
        }
        if (frame.demo) return;
        const duel = !!frame.match;
        const own = away ? this.red : this.blue;
        const other = away ? this.blue : this.red;
        const a = own.contact(
            frame,
            frame.opponent?.poise ?? frame.targetPoise,
            clock,
            frame.match?.opponentHealth === 0,
            !!away,
        );
        const b = duel && other.contact(frame.opponent, frame.poise, clock, frame.match.playerHealth === 0, !away);
        if (!a && !b) return;
        if (frame.match?.phase === 'result' || globalThis.document?.hidden) return;
        // A ring-out is known only after the fall. On replay, accent just
        // the confirmed winning kick, including when both fighters hit.
        if (a && decider === 'player') a.decisive = true;
        if (b && decider === 'opponent') b.decisive = true;
        // Consume metadata once. Start the sound, pose and light together on
        // the first presented sample, even when several Worker ticks arrived.
        const hits = [a, b].filter(Boolean).sort((x, y) => y.weight - x.weight);
        this.#pending = { hits, duel, cliff: !!frame.match?.ring, pose: frame.contactPose };
    }
    #strike(clock, motionClock, away) {
        const { hits, duel, cliff, pose } = this.#pending;
        this.#pending = null;
        const [lead, second] = hits;
        // Always show the contact sample once. Don't add a full second
        // hold when a slow display or an online confirmation arrives late.
        const elapsedMs = Math.max(0, (clock - (pose?.clock ?? clock)) * 1000);
        for (const hit of hits) {
            hit.clock = clock;
            hit.power = clamp((hit.speed ?? 4) / 8, 0, 1);
            hit.secondary = hit !== lead;
            hit.holdMs = Math.max(0, hit.holdMs - elapsedMs);
            (hit.red ? this.red : this.blue).flash(hit);
            const heavy = hit.kind === 'heavy';
            const voice = duel ? (heavy ? 'crack' : 'pad') : heavy ? 'bagHeavy' : 'bag';
            const pan = this.#pan(hit.point);
            this.#sound.play(voice, (0.72 + 0.28 * hit.power) * (second ? 0.72 : 1), pan);
            if (!hit.secondary && hit.broken && !hit.ko) this.#sound.play('break', 0.5, pan);
            else if (!hit.secondary && cliff && hit.weight >= RESPONSE.heavy.weight)
                this.#sound.play('rush', 0.42, pan);
            this.#effects.hit(hit, motionClock, away, this.#motion.matches);
        }
        if (this.#motion.matches) return;
        const direction = new Vector3().copy(lead.incoming ?? { x: 0, y: 0, z: 0 });
        if (second?.incoming) direction.add(second.incoming).multiplyScalar(0.5);
        this.#recoil(clock, direction, lead.weight, lead.power, lead.holdMs, pose);
    }
    #recoil(clock, incoming, weight, speed, holdMs, pose) {
        this.#camera.reset();
        const force = weight * (0.72 + 0.28 * speed);
        this.#camera.addTrauma(force * 0.87);
        this.#camera.punch(force * 0.158);
        this.#kickAt = clock;
        this.#hold = holdMs;
        this.#contactPose = pose;
        this.#ownPose.reset();
        this.#otherPose.reset();
        const origin = this.#scene.worldToScreenInto(0, 0, 0, {});
        const tip = this.#scene.worldToScreenInto(incoming?.x ?? 0, incoming?.y ?? 0, incoming?.z ?? 0, {});
        const scale = force / this.#scene.pixelsPerMeter;
        this.#kickX = (tip.x - origin.x) * scale;
        this.#kickY = (tip.y - origin.y) * scale;
    }
    clearImpact() {
        this.#pending = this.#contactPose = null;
        this.blue.clearFlash();
        this.red.clearFlash();
        this.#kickAt = -Infinity;
        this.#hold = 0;
        this.#camera.reset();
        this.#effects.reset();
    }
    present(frame, replay) {
        // Motion samples use game seconds. Contact pulses use uninterrupted
        // display seconds, including the close angle's slow-motion section.
        const clock = replay?.elapsed ?? frame.clock;
        const dt = this.#clock === undefined ? 0 : clamp((clock - this.#clock) * 1000, 0, 64);
        this.#clock = clock;
        if (frame.boards?.arcade?.stage > this.#arcadeStage) {
            this.#arcadeStage = frame.boards.arcade.stage;
            this.#sound.play('stamp', 0.88);
        }
        if (frame.match && !this.#started) {
            this.#started = true;
            if (frame.match.phase === 'fighting') this.#sound.play('bell', 0.7);
        }
        this.#camera.setEnabled(!this.#motion.matches);
        if (this.#pending && clock >= (this.#pending.pose?.clock ?? clock) - 1e-6)
            this.#strike(clock, replay?.contactTime ?? frame.clock, !!frame.redSeat);
        const left = frame.redSeat ? this.red : this.blue;
        const right = frame.redSeat ? this.blue : this.red;
        left.paint(frame, clock, this.#sound, this.#pan(frame.parts[1][0]), this.#motion.matches);
        if (frame.opponent)
            right.paint(
                frame.opponent,
                clock,
                this.#sound,
                this.#pan(frame.opponent.parts[1][0]),
                this.#motion.matches,
            );
        if (frame.boards && this.#boards.advance(clock, this.#sound) && !this.#motion.matches) {
            this.#camera.addTrauma(0.53);
            this.#camera.punch(0.087);
        }
        this.#camera.update(dt, this.#view);
        const age = (clock - this.#kickAt) * 1000;
        if (!this.#motion.matches && age >= 0 && age < 145) {
            const recoil = Math.cos(age * 0.042) * (1 - age / 145) ** 2 * Math.min(this.#scene.width * 0.019, 13);
            this.#view.shakeX += recoil * this.#kickX;
            this.#view.shakeY += recoil * this.#kickY;
        }
        if (
            (this.#hold || this.#contactPose) &&
            !this.#motion.matches &&
            age >= 0 &&
            age < this.#hold + RELEASE_MS &&
            frame.match?.phase !== 'result'
        ) {
            const t = clamp((age - this.#hold) / RELEASE_MS, 0, 1);
            const blend = t * t * (3 - 2 * t);
            frame = this.#ownPose.sample(frame, blend, this.#contactPose);
            if (frame.opponent)
                frame.opponent = this.#otherPose.sample(frame.opponent, blend, this.#contactPose?.opponent);
        } else this.#contactPose = undefined;
        if (frame.match?.ring?.loss && !this.#ringCall) {
            this.#ringCall = true;
            const loss = frame.match.ring.loss;
            const athlete = loss === 'player' ? frame : frame.opponent;
            this.#sound.play('plunge', 1, loss === 'both' ? 0 : this.#pan(athlete.parts[0][0]));
            if (!this.#motion.matches) {
                this.#camera.addTrauma(0.7);
                this.#camera.punch(0.084);
            }
        }
        if (replay) this.#scene.paintReplay(frame, replay.clip, replay.cut, this, this.#view);
        else this.#scene.paint(frame, this, this.#view);
        this.#effects.paint(frame, this.#motion.matches, clock);
    }
    #cut;
    paintReplay({ pose, cut, contact, first, next }, clip, elapsed) {
        if (this.#cut !== cut) {
            this.reset();
            this.#cut = cut;
        }
        // The wide shot may advance several recorded steps per display frame.
        // Feed the intervening arc too, not just its two endpoints.
        if (!this.#motion.matches) {
            for (let i = first; i < next; ++i) this.#effects.sampleKicks(clip.frames[i]);
        }
        if (contact) {
            const contactPose = { ...contact, clock: elapsed };
            const decider = clip.ring && contact.clock === clip.hit ? clip.attacker : undefined;
            this.confirmed({ ...contact, contactPose }, elapsed, contact.redSeat, decider);
        }
        this.present(pose, { clip, cut, elapsed, contactTime: contact?.clock });
    }
    endReplay() {
        this.reset();
        this.#scene.endReplay();
    }
    finish(match, stage) {
        if (this.#finished || match.phase !== 'result') return;
        this.#finished = true;
        this.#sound.play(match.reason === 'ko' ? 'ko' : 'bell', 0.9);
        if (stage !== undefined && match.winner === 'player') this.#sound.play('stamp', 0.92);
    }
    reset() {
        this.#cut = undefined;
        this.#started = false;
        this.#finished = false;
        this.#ringCall = false;
        this.#clock = undefined;
        this.blue = new FighterCues();
        this.red = new FighterCues();
        this.clearImpact();
        this.#boards.reset();
        this.#arcadeStage = 1;
        this.#scene.resetImpact();
        this.#sound.stop();
    }
}
