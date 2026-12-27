// The simulation owns the input sequence, contact damage and posture meter.
export const ATTACKS = Object.freeze({
    light: Object.freeze({
        rate: 1400,
        recoveryRate: 1850,
        damage: 8,
        bonus: 0.65,
        impulse: 0.35,
        preferred: ['front', 'round'],
    }),
    heavy: Object.freeze({
        rate: 1320,
        recoveryRate: 1450,
        damage: 17,
        bonus: 1.1,
        impulse: 0.7,
        preferred: ['side', 'axe'],
    }),
});
export const MOVE_SPEED = 2.75;
export const COMBO_WINDOW = 0.65;
export const ATTACK_BUFFER_SECONDS = 0.15;
export const POISE_MAX = 32;
export const POISE_DELAY = 3;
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

    #isExpired(now) {
        return this.#pending !== null && now - this.#pending.at >= ATTACK_BUFFER_SECONDS;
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

export function strikeRate(action) {
    return action.phase > action.clip.contact + 0.12 ? action.profile.recoveryRate : action.profile.rate;
}

export function damageFor(kind, speed) {
    const profile = ATTACKS[kind];
    return Math.round(profile.damage + Math.min(8, Math.max(0, speed)) * profile.bonus);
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
            this.#value = Math.max(0, this.#value - dt * POISE_DECAY);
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
export function createPoise(...args) {
    return new Poise(...args);
}
