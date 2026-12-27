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
export const BUFFER_LIMIT = 6;
export const POISE_MAX = 32;
export const POISE_DELAY = 3;
export const POISE_DECAY = 10;

export function strikeRate(action) {
    return action.phase > action.clip.contact + 0.12 ? action.profile.recoveryRate : action.profile.rate;
}

export function damageFor(kind, speed) {
    const profile = ATTACKS[kind];
    return Math.round(profile.damage + Math.min(8, Math.max(0, speed)) * profile.bonus);
}

export function createPoise() {
    let value = 0,
        quiet = 0,
        broken = false;
    return {
        hit(damage, force = false) {
            if (broken && !force) return false;
            quiet = 0;
            value = Math.min(POISE_MAX, value + damage);
            broken = force || value >= POISE_MAX;
            if (broken) value = POISE_MAX;
            return broken;
        },
        tick(dt, recovering = false) {
            quiet += dt;
            if (recovering) return;
            if (broken && quiet >= 1.2) {
                value = 0;
                broken = false;
            } else if (!broken && quiet > POISE_DELAY) {
                value = Math.max(0, value - dt * POISE_DECAY);
            }
        },
        restored() {
            value = 0;
            broken = false;
            quiet = 0;
        },
        snapshot() {
            return { value, max: POISE_MAX, broken };
        },
    };
}
