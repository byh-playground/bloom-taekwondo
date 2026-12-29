import { TimedEdgeBuffer } from '../../sdk/input.js';
import { ActionSequences, BreakGauge, RechargingPool } from '../../sdk/behavior.js';

// Game-specific combat definitions. The same sequence table drives the HUD and fighter.
export const ATTACKS = Object.freeze({
    light: Object.freeze({
        rate: 1400,
        recoveryRate: 1850,
        damage: 10,
        bonus: 0.65,
        impulse: 0.35,
        preferred: ['front', 'round'],
    }),
    heavy: Object.freeze({
        rate: 1320,
        recoveryRate: 1450,
        damage: 15,
        bonus: 1.1,
        impulse: 0.7,
        preferred: ['side', 'axe'],
    }),
});
export const MOVE_SPEED = 2.75;
export const COMBO_WINDOW = 0.65;
export const ATTACK_BUFFER_SECONDS = 0.15;
export const POISE_MAX = 50;
export const POISE_DELAY = 2;
export const POISE_DECAY = 10;

export class AttackBuffer extends TimedEdgeBuffer {
    constructor() {
        super({
            windowMs: ATTACK_BUFFER_SECONDS * 1000,
            followUpMs: COMBO_WINDOW * 1000,
            copy: AttackBuffer.#copyAttack,
        });
    }
    static #copyAttack({ kind, target }) {
        if (
            !Object.hasOwn(ATTACKS, kind) ||
            !target ||
            !Number.isFinite(target.x) ||
            !Number.isFinite(target.y) ||
            !Number.isFinite(target.z)
        )
            return null;
        return { kind, target: { ...target } };
    }
}

export const FINISHERS = {
    평평: { id: 'short', label: '짧은 옆 밀어차기', clip: 'side' },
    평강: { id: 'round', label: '돌려차기', clip: 'round' },
    강강: { id: 'axe', label: '들어찍기', clip: 'axe' },
    평평평: { id: 'double', label: '이중 옆 밀기', clip: 'side' },
    평평강: { id: 'pair', label: '연속 돌려차기', clip: 'round' },
    평강평: { id: 'narae', label: '나래차기', clip: 'round' },
    평강강: { id: 'tornado', label: '돌개차기', clip: 'round' },
    강평평: { id: 'sidehook', label: '옆후리기', clip: 'round' },
    강평강: { id: 'back', label: '뒷차기', clip: 'side' },
    강강평: { id: 'hook', label: '뒤후리기', clip: 'round' },
};
const SEQUENCES = new ActionSequences(FINISHERS);
export const STAMINA_MAX = 100;
const REST_DELAY_MS = 500;
export const STAMINA = Object.freeze({
    max: STAMINA_MAX,
    rate: STAMINA_MAX / 5,
    delayMs: REST_DELAY_MS,
    boostAfterMs: REST_DELAY_MS * 2,
    boostMultiplier: 4,
    tolerance: 1e-8,
});
export const HEAD_MULTIPLIER = 1.3;

export class CombatRules {
    static staminaGain(elapsed, dt) {
        return RechargingPool.gain(STAMINA, elapsed, dt);
    }
    static finisher(chain, letter) {
        return SEQUENCES.resolve(chain, letter);
    }
    static advanceCommand(chain, letter) {
        // A completed three-key move consumes all its keys. Two-key moves
        // can still grow into a longer command on the next attack.
        if (chain.length === 2 && Object.hasOwn(FINISHERS, chain + letter)) return '';
        return SEQUENCES.advance(chain, letter);
    }
    static cost(kind, height) {
        const lift = Math.min(1, Math.max(0, (height - 1.29) / (1.65 - 1.29)));
        return Math.round((STAMINA_MAX / 10) * (kind === 'heavy' ? 2 : 1) * (1 + lift * 0.5));
    }
    static healthDamage(base, head) {
        return head ? Math.round(base * HEAD_MULTIPLIER) : base;
    }

    static timeToContact(clip, profile, phase, flight) {
        if (!flight) return Math.max(0, ((clip.contact - phase) * clip.durationMs) / profile.rate);
        const { launch, preparation, toStrike } = flight;
        const windup = preparation * Math.max(0, 1 - phase / launch);
        return windup + toStrike * Math.max(0, (clip.contact - Math.max(phase, launch)) / (clip.contact - launch));
    }

    static strikeRate(action) {
        if (action.flight) {
            const { launch, preparation, toStrike, toLand, recovery } = action.flight;
            const { phase, clip } = action;
            const rate =
                phase < launch
                    ? launch / preparation
                    : phase < clip.contact
                      ? (clip.contact - launch) / toStrike
                      : phase < 0.86
                        ? (0.86 - clip.contact) / toLand
                        : 0.14 / recovery;
            return rate * clip.durationMs;
        }
        return action.phase > action.clip.contact + 0.12 ? action.profile.recoveryRate : action.profile.rate;
    }

    static damageFor(kind, speed) {
        const profile = ATTACKS[kind];
        return Math.round(profile.damage + Math.min(8, Math.max(0, speed)) * profile.bonus);
    }
}
export class Poise extends BreakGauge {
    constructor() {
        super({ max: POISE_MAX, decayDelayMs: POISE_DELAY * 1000, decayRate: POISE_DECAY, resetAfterMs: 1200 });
    }
}
