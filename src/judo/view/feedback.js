import { AudioPlayer } from '../../../sdk/audio.js';
const toast = document.querySelector('#toast');
// The initial fabric slap and the deeper compression of the mat are one cue.
const matSound = new AudioPlayer({
    headroom: 0.65,
    synthesis: { attackMs: 2 },
    sounds: {
        brush: {
            category: 'sfx',
            layers: [
                { kind: 'noise', hz: 870, ms: 85, gain: 0.28 },
                { kind: 'tone', type: 'sine', hz: 165, end: 82, ms: 86, gain: 0.28 },
            ],
        },
        ippon: {
            category: 'sfx',
            layers: [
                { kind: 'noise', hz: 3300, ms: 76, gain: 0.8 },
                { kind: 'tone', type: 'sine', hz: 129, end: 43, ms: 310, gain: 0.86, delay: 3 },
                { kind: 'noise', hz: 900, ms: 205, gain: 0.96, delay: 8 },
                { kind: 'tone', type: 'sine', hz: 84, end: 47, ms: 390, gain: 0.74, delay: 30 },
            ],
        },
    },
});
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const IPPON_TOAST_MS = 1350;
let lastIppon = 0;
let lastPlayerIppon = 0;
let impactAt = -Infinity;
let impactStrength = 0;
let impactPose = null;
let toastUntil = 0;
let prevFalls = { p: 0, o: 0 };

let muted = false,
    hooked = false;
export function sound(on) {
    muted = !on;
    if (muted) matSound.stopAll();
}
export function resetFeedback() {
    matSound.stopAll();
    lastIppon = lastPlayerIppon = toastUntil = 0;
    impactAt = -Infinity;
    impactPose = null;
    hooked = false;
    toast.style.opacity = '0';
    prevFalls = { p: 0, o: 0 };
}
export function effects(snap, now) {
    if (snap.hooked && !hooked && !muted) matSound.play('brush', 0.7);
    hooked = snap.hooked;
    if (snap.ippons + snap.opponentIppons > lastIppon) {
        impactAt = now;
        impactPose = snap;
        const landed = snap.ippons > lastPlayerIppon ? 1 : 0;
        impactStrength = Math.min(1, snap.landingImpulse[landed] / (2 * snap.ipponImpulse));
        if (!muted) matSound.play('ippon', impactStrength);
        toast.classList.add('ippon');
        toast.textContent = snap.ippons > lastPlayerIppon ? '한판!' : '상대 한판!';
        toastUntil = now + IPPON_TOAST_MS;
    }
    lastPlayerIppon = snap.ippons;
    lastIppon = snap.ippons + snap.opponentIppons;

    const age = now - impactAt;
    // The existing fall counter can update several frames after the impact.
    if (age >= IPPON_TOAST_MS && (snap.opponent.falls > prevFalls.o || snap.player.falls > prevFalls.p)) {
        toast.classList.remove('ippon');
        toast.textContent = snap.player.falls > prevFalls.p ? '넘어졌다…' : '넘겼다!';
        toastUntil = now + 1000;
    }
    prevFalls = { p: snap.player.falls, o: snap.opponent.falls };
}
export function impact(now) {
    toast.style.opacity = now < toastUntil ? '1' : '0';
    const age = now - impactAt;
    if (age >= 50 || reducedMotion.matches) impactPose = null;
    const rebound =
        age < 180 && !reducedMotion.matches ? 0.052 * impactStrength * Math.cos(age * 0.05) * (1 - age / 180) ** 2 : 0;
    return { pose: impactPose, rebound };
}
