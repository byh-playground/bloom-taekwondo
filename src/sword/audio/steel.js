let volume = 0.75;
export function changeVolume(percent) {
    volume = percent / 100;
    document.getElementById('volume').value = percent;
    const mute = document.getElementById('mute');
    mute.style.opacity = percent ? '1' : '.5';
    mute.setAttribute('aria-label', percent ? '음소거' : '효과음 켜기');
}
let audio;
window.addEventListener('pointerdown', () => {
    if (!window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
});
function clang() {
    if (!audio || audio.state !== 'running') return;
    for (const [frequency, gain, life] of [
        [310, 0.11, 0.07],
        [1130, 0.055, 0.18],
        [2410, 0.038, 0.28],
        [3960, 0.03, 0.22],
        [5280, 0.016, 0.11],
    ]) {
        const oscillator = audio.createOscillator(),
            level = audio.createGain(),
            t = audio.currentTime;
        oscillator.type = 'triangle';
        oscillator.frequency.value = frequency;
        level.gain.setValueAtTime(gain * volume, t);
        level.gain.exponentialRampToValueAtTime(0.0001, t + life);
        oscillator.connect(level).connect(audio.destination);
        oscillator.start(t);
        oscillator.stop(t + life);
    }
}

export function impactSound(result) {
    if (!volume) return;
    if (result.impulse) clang();
    if (result.metrics && audio?.state === 'running') {
        const t = audio.currentTime,
            tone = audio.createOscillator(),
            gain = audio.createGain();
        tone.type = 'triangle';
        tone.frequency.setValueAtTime(196, t);
        tone.frequency.exponentialRampToValueAtTime(40, t + 0.12);
        gain.gain.setValueAtTime(0.36 * volume, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
        tone.connect(gain).connect(audio.destination);
        tone.start(t);
        tone.stop(t + 0.2);
    }
}
export function swing(heavy) {
    if (!volume || audio?.state !== 'running') return;
    const time = audio.currentTime,
        life = heavy ? 0.24 : 0.15;
    const source = audio.createBufferSource(),
        filter = audio.createBiquadFilter(),
        gain = audio.createGain();
    source.buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * life), audio.sampleRate);
    const data = source.buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(heavy ? 1600 : 2400, time);
    filter.frequency.exponentialRampToValueAtTime(230, time + life);
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(volume * (heavy ? 0.46 : 0.28), time + life * 0.28);
    gain.gain.linearRampToValueAtTime(0, time + life);
    source.connect(filter).connect(gain).connect(audio.destination);
    source.start();
}
