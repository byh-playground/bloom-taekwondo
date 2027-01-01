import { BoardCues } from './board-effects.js';
import { Quaternion, Vector3 } from 'three';
import { CameraFeel } from '../../sdk/camera-feel.js';
import { StrikeEffects } from './strike-effects.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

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
    contact(attacker, target, clock, ko, red) {
        const last = attacker.last;
        if (!target?.broken) this.#broken = false;
        if (!(attacker.hits > this.#hits) || !last?.impact || !last.hit) return null;
        this.#hits = attacker.hits;
        this.#contact = clock;
        this.kind = last.kind;
        this.#id = Math.max(this.#id, last.id);
        const broken = !!target?.broken && !this.#broken;
        this.#broken = !!target?.broken;
        return {
            clock,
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
    paint(body, clock, sound, pan, reduced) {
        this.age = Math.max(0, clock - this.#contact);
        this.glow = reduced ? 0 : Math.max(0, 1 - this.age / 0.104) ** 2 * (this.kind === 'heavy' ? 0.83 : 0.39);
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
    #captured = false;
    reset() {
        this.#captured = false;
    }
    sample(body, blend, shake) {
        for (let i = 0; i < body.parts.length; i++) {
            const [p, q] = body.parts[i];
            const [start, rotation] = this.#origin[i];
            if (!this.#captured) {
                start.copy(p);
                rotation.copy(q);
            }
            const [out, orientation] = this.#shown[i];
            out.copy(start).lerp(p, blend);
            out.x += shake;
            orientation.copy(rotation).slerp(this.#target.copy(q), blend);
        }
        this.#captured = true;
        return { ...body, parts: this.#shown };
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
    #sourceRed = false;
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
    confirmed(frame, clock, away) {
        if (frame.boards) {
            const last = frame.boards.last;
            if (!last || !this.#boards.contact(last, this.#sound, this.#pan(last.point))) return;
            // A board resists the foot. Keep its first contact crisp while later
            // fractures and the player's actual motion proceed on the shared clock.
            if (!this.#motion.matches) {
                const speed = clamp((frame.last?.speed ?? 4) / 8, 0, 1);
                const weight = 0.29 + speed * 0.29;
                this.#recoil(clock, frame.last?.incoming, false, weight, speed, 0.019 + 0.02 * speed);
            }
            return;
        }
        const duel = !!frame.match;
        const cliff = !!frame.match?.ring;
        this.#contact(
            frame,
            frame.opponent?.poise ?? frame.targetPoise,
            clock,
            !!away,
            duel,
            frame.match?.opponentHealth === 0,
            cliff,
        );
        if (duel) this.#contact(frame.opponent, frame.poise, clock, !away, true, frame.match.playerHealth === 0, cliff);
    }
    #contact(attacker, target, clock, red, duel, ko, cliff) {
        const hit = (red ? this.red : this.blue).contact(attacker, target, clock, ko, red);
        if (!hit) return;
        const heavy = hit.kind === 'heavy';
        const speed = clamp((hit.speed ?? 4) / 8, 0, 1);
        const pan = this.#pan(hit.point);
        const voice = duel ? (heavy ? 'crack' : 'pad') : heavy ? 'bagHeavy' : 'bag';
        this.#sound.play(voice, 0.73 + 0.27 * speed, pan);
        if (hit.broken) this.#sound.play('break', 0.83, pan);
        if (cliff) this.#sound.play('rush', 0.56 + 0.37 * speed, pan);
        this.#effects.hit(hit);
        if (!this.#motion.matches) {
            const weight = ko ? 1 : hit.broken ? 0.84 : hit.counter ? 0.7 : heavy ? 0.55 : hit.technique ? 0.38 : 0.23;
            const hold = ko ? 0.065 : hit.broken ? 0.05 : hit.counter ? 0.042 : heavy || hit.air ? 0.03 : 0;
            this.#recoil(
                clock,
                hit.incoming,
                red,
                cliff ? Math.max(0.45, weight) : weight,
                speed,
                cliff ? Math.max(hold, 0.024) : hold,
            );
        }
    }
    #recoil(clock, incoming, red, weight, speed, hold) {
        this.#camera.addTrauma(weight * (0.7 + 0.24 * speed));
        this.#camera.punch(weight * (0.078 + 0.065 * speed));
        this.#kickAt = clock;
        this.#hold = hold;
        this.#sourceRed = red;
        this.#ownPose.reset();
        this.#otherPose.reset();
        this.#kickX = (incoming?.x ?? 0) * weight;
        this.#kickY = -(incoming?.y ?? 0) * weight;
    }
    present(frame) {
        const clock = frame.clock;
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
        this.#camera.setEnabled(!this.#motion.matches);
        if (frame.boards && this.#boards.advance(clock, this.#sound) && !this.#motion.matches) {
            this.#camera.addTrauma(0.53);
            this.#camera.punch(0.087);
        }
        this.#camera.update(dt, this.#view);
        const age = clock - this.#kickAt;
        if (!this.#motion.matches && age >= 0 && age < 0.14) {
            const recoil = Math.cos(age * 45) * (1 - age / 0.14) ** 2 * Math.min(this.#scene.width * 0.011, 8);
            this.#view.shakeX += recoil * this.#kickX;
            this.#view.shakeY += recoil * this.#kickY;
        }
        if (
            this.#hold &&
            !this.#motion.matches &&
            age >= 0 &&
            age < this.#hold + 0.048 &&
            frame.match?.phase !== 'result'
        ) {
            const blend = clamp((age - this.#hold) / 0.048, 0, 1);
            const shake = Math.sin(age * 185) * 0.022 * (1 - blend);
            const received = !!frame.redSeat !== this.#sourceRed;
            frame = this.#ownPose.sample(frame, blend, received ? shake : 0);
            if (frame.opponent) frame.opponent = this.#otherPose.sample(frame.opponent, blend, received ? 0 : shake);
        }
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
        this.#scene.paint(frame, this, this.#view);
        this.#effects.paint(frame, this.#motion.matches);
    }
    paintReplay(pose, clip, cut) {
        this.#scene.paintReplay(pose, clip, cut);
        this.#effects.paintReplay(pose, clip, cut, this.#motion.matches);
    }
    endReplay() {
        this.#effects.reset();
        this.#scene.endReplay();
    }
    finish(match, stage) {
        if (this.#finished || match.phase !== 'result') return;
        this.#finished = true;
        this.#sound.play(match.reason === 'ko' ? 'ko' : 'bell', 0.9);
        if (stage !== undefined && match.winner === 'player') this.#sound.play('stamp', 0.92);
    }
    reset() {
        this.#started = false;
        this.#finished = false;
        this.#ringCall = false;
        this.#clock = undefined;
        this.blue = new FighterCues();
        this.red = new FighterCues();
        this.#kickAt = -Infinity;
        this.#camera.reset();
        this.#boards.reset();
        this.#arcadeStage = 1;
        this.#effects.reset();
        this.#scene.resetImpact();
        this.#sound.stop();
    }
}
