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
        return { clock, kind: last.kind, point: last.impact, speed: last.speed, broken, ko, red };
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

export class MatchFeel {
    blue = new FighterCues();
    red = new FighterCues();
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
    #finished = false;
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
        const duel = !!frame.match;
        this.#contact(
            frame,
            frame.opponent?.poise ?? frame.targetPoise,
            clock,
            !!away,
            duel,
            frame.match?.opponentHealth === 0,
        );
        if (duel) this.#contact(frame.opponent, frame.poise, clock, !away, true, frame.match.playerHealth === 0);
    }
    #contact(attacker, target, clock, red, duel, ko) {
        const hit = (red ? this.red : this.blue).contact(attacker, target, clock, ko, red);
        if (!hit) return;
        const heavy = hit.kind === 'heavy';
        const speed = clamp((hit.speed ?? 4) / 8, 0, 1);
        const pan = this.#pan(hit.point);
        const voice = duel ? (heavy ? 'crack' : 'pad') : heavy ? 'bagHeavy' : 'bag';
        this.#sound.play(voice, 0.73 + 0.27 * speed, pan);
        if (hit.broken) this.#sound.play('break', 0.83, pan);
        this.#effects.hit(hit);
        if (!this.#motion.matches) {
            this.#camera.addTrauma(ko ? 0.94 : hit.broken ? 0.74 : heavy ? 0.53 : 0.19);
            this.#camera.punch(ko ? 0.105 : hit.broken ? 0.077 : heavy ? 0.048 : 0.014);
        }
    }
    present(frame) {
        const clock = frame.clock;
        const dt = this.#clock === undefined ? 0 : clamp((clock - this.#clock) * 1000, 0, 64);
        this.#clock = clock;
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
        this.#camera.update(dt, this.#view);
        this.#scene.paint(frame, this, this.#view);
        this.#effects.paint(frame, this.#motion.matches);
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
        this.#clock = undefined;
        this.blue = new FighterCues();
        this.red = new FighterCues();
        this.#camera.reset();
        this.#effects.reset();
        this.#scene.resetImpact();
        this.#sound.stop();
    }
}
