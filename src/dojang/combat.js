// The simulation owns the input sequence, contact damage and posture meter.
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

// One intent per stage. Time is explicit so the UI and deterministic physics
// use the same expiry rule. Forwarding preserves age instead of restarting it.
export class AttackBuffer {
    #pending = null;
    capture() {
        return structuredClone(this.#pending);
    }
    load(data) {
        this.#pending = structuredClone(data);
    }

    put(command, now) {
        if (!command) return;
        const age = command.age ?? 0;
        if (
            !Object.hasOwn(ATTACKS, command.kind) ||
            !command.target ||
            !['x', 'y', 'z'].every((axis) => Number.isFinite(command.target[axis])) ||
            !Number.isFinite(age) ||
            age < 0
        )
            return;
        this.#pending =
            age < ATTACK_BUFFER_SECONDS
                ? { command: { kind: command.kind, target: { ...command.target } }, at: now - age }
                : null;
    }

    // Only the fighter can extend a fresh input, and only after a confirmed hit.
    // Transport and aim still use the original timestamp and target.
    holdForChain(now) {
        if (this.#pending && !this.#isExpired(now)) this.#pending.followUp = true;
    }
    endChain(now) {
        if (this.#pending) this.#pending.followUp = false;
        this.expire(now);
    }
    #isExpired(now) {
        return (
            this.#pending !== null &&
            now - this.#pending.at >= (this.#pending.followUp ? COMBO_WINDOW : ATTACK_BUFFER_SECONDS)
        );
    }

    peek(now) {
        const pending = this.#pending;
        if (!pending || this.#isExpired(now)) return null;
        return {
            kind: pending.command.kind,
            target: { ...pending.command.target },
            age: Math.max(0, now - pending.at),
        };
    }

    expire(now) {
        if (this.#isExpired(now)) this.clear();
    }

    take(now) {
        const command = this.peek(now);
        this.clear();
        return command;
    }

    clear() {
        this.#pending = null;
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
export const STAMINA_MAX = 100;
const REST_DELAY = 0.5;
const BREATHER = REST_DELAY * 2;
const RECOVERY = STAMINA_MAX / 5;
export const HEAD_MULTIPLIER = 1.3;

export class CombatRules {
    // Integrate both boundaries even when a simulation step crosses one.
    // Only starting a kick resets elapsed time. Running out never extends the delay.
    static staminaGain(elapsed, dt) {
        const after = (threshold) => Math.min(dt, Math.max(0, elapsed + dt - threshold));
        return RECOVERY * (after(REST_DELAY) + 3 * after(BREATHER));
    }
    static finisher(chain, letter) {
        return FINISHERS[chain + letter] ?? FINISHERS[chain.slice(-1) + letter];
    }
    static cost(kind, height) {
        const lift = Math.min(1, Math.max(0, (height - 1.29) / (1.65 - 1.29)));
        return Math.round((STAMINA_MAX / 10) * (kind === 'heavy' ? 2 : 1) * (1 + lift * 0.5));
    }
    static healthDamage(base, head) {
        return head ? Math.round(base * HEAD_MULTIPLIER) : base;
    }

    static strikeRate(action) {
        return action.phase > action.clip.contact + 0.12 ? action.profile.recoveryRate : action.profile.rate;
    }

    static damageFor(kind, speed) {
        const profile = ATTACKS[kind];
        return Math.round(profile.damage + Math.min(8, Math.max(0, speed)) * profile.bonus);
    }
}
export class Poise {
    #value;
    #quiet;
    #broken;
    constructor() {
        this.#value = 0;
        this.#quiet = 0;
        this.#broken = false;
    }
    capture() {
        return [this.#value, this.#quiet, this.#broken];
    }
    load(data) {
        [this.#value, this.#quiet, this.#broken] = data;
    }
    hit(damage, force = false) {
        if (this.#broken && !force) return false;
        this.#quiet = 0;
        this.#value = Math.min(POISE_MAX, this.#value + damage);
        this.#broken = force || this.#value >= POISE_MAX;
        if (this.#broken) this.#value = POISE_MAX;
        return this.#broken;
    }
    tick(dt, recovering = false) {
        this.#quiet += dt;
        if (recovering) return;
        if (this.#broken && this.#quiet >= 1.2) {
            this.#value = 0;
            this.#broken = false;
        } else if (!this.#broken && this.#quiet > POISE_DELAY) {
            this.#value = Math.max(0, this.#value - Math.min(dt, this.#quiet - POISE_DELAY) * POISE_DECAY);
        }
    }
    restored() {
        this.#value = 0;
        this.#broken = false;
        this.#quiet = 0;
    }
    snapshot() {
        return { value: this.#value, max: POISE_MAX, broken: this.#broken };
    }
}
