const SAMPLE_RATE = 24000;
const SAMPLES_PER_MS = SAMPLE_RATE / 1000;
const RAD = (2 * Math.PI) / SAMPLE_RATE;

// Bake mono foley once. All times below are milliseconds; decay is the
// time to 1/e, not the total sample length. No synthesis in the frame loop.
class FoleyBuffer {
    #data;
    #seed;
    constructor(ms, seed) {
        this.#data = new Float32Array(ms * SAMPLES_PER_MS);
        this.#seed = seed;
    }

    // A damped material mode. Impact tension relaxes quickly; the remaining
    // wood, shell or metal rings at the resting frequency.
    mode(at, hz, decay, level, bend = 0, settle = 12) {
        const fade = Math.exp(-1 / (SAMPLES_PER_MS * decay));
        const relax = Math.exp(-1 / (SAMPLES_PER_MS * settle));
        const start = Math.round(at * SAMPLES_PER_MS);
        const end = Math.min(this.#data.length, start + 7 * decay * SAMPLES_PER_MS);
        // A fixed-frequency steel partial is a decaying second-order resonator.
        // Long tails only need two multiplies per sample.
        if (bend === 0) {
            const omega = hz * RAD;
            const a = 2 * fade * Math.cos(omega);
            const b = fade * fade;
            let previous = 0;
            let value = level * Math.sin(omega);
            for (let i = start; i < end; i++) {
                this.#data[i] += value;
                const next = a * value - b * previous;
                previous = value;
                value = next;
            }
            return;
        }
        let phase = 0;
        for (let i = start; i < end; i++) {
            phase += (hz + bend) * RAD;
            this.#data[i] += level * Math.sin(phase);
            level *= fade;
            bend *= relax;
        }
    }

    // Broad moving noise band for cloth, air and the short contact patch.
    air(at, rise, decay, low, high, level, sweep = 1) {
        const start = Math.round(at * SAMPLES_PER_MS);
        const peak = start + Math.round(rise * SAMPLES_PER_MS);
        const end = Math.min(this.#data.length, peak + 6 * decay * SAMPLES_PER_MS);
        const fade = Math.exp(-1 / (decay * SAMPLES_PER_MS));
        let lo = 0,
            hi = 0,
            slow = 0,
            fast = 0,
            seed = this.#seed;
        for (let i = start; i < end; i++) {
            if ((i - start) % SAMPLES_PER_MS === 0) {
                const shift = 1 + ((sweep - 1) * (i - start)) / (end - start);
                slow = 1 - Math.exp(-low * shift * RAD);
                fast = 1 - Math.exp(-high * shift * RAD);
            }
            seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
            const source = seed / 2147483648 - 1;
            hi += fast * (source - hi);
            lo += slow * (source - lo);
            if (i >= peak) level *= fade;
            const envelope = i < peak ? (i - start) / (peak - start) : 1;
            this.#data[i] += (hi - lo) * level * envelope;
        }
        this.#seed = seed;
    }

    // Reflections off the mat and opposite walls are printed into the same
    // buffer. They cost no additional voices and stop with the original cue.
    finish() {
        const data = this.#data;
        let peak = 0,
            dc = 0;
        const highPass = 1 - Math.exp(-44 * RAD);
        for (let i = 0; i < data.length; i++) {
            const wet =
                data[i] +
                (i >= 307 ? 0.17 * data[i - 307] : 0) -
                (i >= 523 ? 0.11 * data[i - 523] : 0) +
                (i >= 953 ? 0.085 * data[i - 953] : 0) -
                (i >= 1507 ? 0.05 * data[i - 1507] : 0);
            dc += highPass * (wet - dc);
            const value = (wet - dc) * Math.min(1, i / 20, (data.length - 1 - i) / 360);
            data[i] = value;
            peak = Math.max(peak, Math.abs(value));
        }
        const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SAMPLE_RATE });
        const channel = buffer.getChannelData(0);
        // Soft saturation makes the initial strike audible on a small speaker.
        const drive = 1.6 / peak;
        for (let i = 0; i < data.length; i++) {
            const x = data[i] * drive;
            channel[i] = x / (1 + 0.46 * Math.abs(x));
        }
        return buffer;
    }
}

const CUES = {
    swish: ['swing', 204, 0.28],
    whip: ['swing', 247, 0.39],
    pad: ['strike', 240, 0.59],
    crack: ['strike', 320, 0.98],
    bag: ['strike', 300, 0.56],
    bagHeavy: ['strike', 385, 0.92],
    break: ['balance', 360, 0.58],
    fall: ['floor', 430, 0.64],
    jump: ['movement', 218, 0.28],
    land: ['movement', 234, 0.33],
    step: ['movement', 135, 0.19],
    bell: ['signal', 920, 0.32],
    ko: ['signal', 1390, 0.5],
    select: ['interface', 105, 0.26],
    stamp: ['interface', 280, 0.55],
};

export class DojangFoley {
    static #prepared = new WeakSet();
    static config = {
        volume: 0.78,
        headroom: 0.47,
        maxVoices: 10,
        synthesis: { attackMs: 1, noiseMs: 50 },
        compressor: { threshold: -13, knee: 9, ratio: 4, attackMs: 1.8, releaseMs: 105 },
        categories: {
            swing: { volume: 1, max: 3, gapMs: 22, priority: 2 },
            strike: { volume: 1, max: 4, gapMs: 0, priority: 6 },
            balance: { volume: 1, max: 2, gapMs: 40, priority: 5 },
            floor: { volume: 1, max: 2, gapMs: 42, priority: 4 },
            movement: { volume: 1, max: 3, gapMs: 45, priority: 1 },
            signal: { volume: 1, max: 2, gapMs: 120, priority: 7 },
            interface: { volume: 1, max: 2, gapMs: 48, priority: 3 },
        },
        // The buffer already carries the envelope; the SDK gain must decay more
        // slowly. Each source ends at the last PCM frame, well before this ramp.
        sounds: Object.fromEntries(
            Object.entries(CUES).map(([id, [category, ms, gain]]) => [
                id,
                { category, layers: [{ kind: 'buffer', bufferId: id, ms: ms * 5, gain }] },
            ]),
        ),
    };

    static prepare(player) {
        if (this.#prepared.has(player)) return;
        let seed = 37689;
        for (const [id, [, ms]] of Object.entries(CUES)) {
            const sound = new FoleyBuffer(ms, seed++);
            this.#voice(id, sound);
            player.setBuffer(id, sound.finish());
        }
        this.#prepared.add(player);
    }

    static #voice(id, s) {
        switch (id) {
            case 'swish':
            case 'whip': {
                const heavy = id === 'whip';
                s.air(0, heavy ? 65 : 42, 41, 130, 710, 1.55, 0.2);
                s.air(10, heavy ? 61 : 38, 25, 840, 3940, 0.34, 0.34);
                s.air(heavy ? 68 : 44, 3, 11, 2200, 8100, 0.26);
                if (heavy) s.air(78, 4, 26, 110, 630, 1.43);
                break;
            }
            case 'pad':
            case 'crack':
            case 'bag':
            case 'bagHeavy': {
                const heavy = id === 'crack' || id === 'bagHeavy';
                const bag = id === 'bag' || id === 'bagHeavy';
                // Vinyl snap, compressed padding, then a short recoil.
                const body = bag ? 92 : 144;
                const tail = bag ? 59 : 36;
                s.air(0, 1.4, bag ? 10 : 6, 1100, 8200, bag ? 0.83 : 1.64);
                s.air(1, 3, 17, 360, 2450, 1.45);
                if (!bag) s.air(4, 1, 11, 1900, 9200, heavy ? 1.67 : 0.97);
                s.mode(1, body, tail, bag ? 0.89 : 0.64, heavy ? 172 : 122, 9);
                s.mode(3, body * 1.86, tail * 0.66, 0.43, 45);
                s.mode(2, bag ? 497 : 756, 12, 0.24, 112, 5);
                s.air(6, 5, tail, 96, 760, 1.06, 0.48);
                if (heavy) {
                    s.mode(9, 75, 72, 0.61, 73, 18);
                    s.air(15, 1, 9, 720, 5100, 0.86);
                    s.air(29, 3, 24, 250, 1440, 0.65);
                }
                if (bag) {
                    s.air(48, 9, 48, 150, 920, 0.71);
                    s.air(60, 9, 54, 1250, 6500, 0.19);
                    s.mode(49, 312, 28, 0.12);
                }
                break;
            }
            case 'break':
                s.air(0, 1, 16, 530, 3600, 1.34);
                s.air(24, 1, 14, 1200, 7500, 0.93);
                s.air(48, 1, 23, 420, 2600, 0.75);
                s.mode(6, 236, 36, 0.41, 235, 8);
                s.mode(24, 128, 68, 0.57, 137, 23);
                s.air(40, 8, 65, 150, 1230, 1.45, 0.31);
                break;
            case 'fall':
                // Shoulder, hip and loose fabric land at different times.
                s.air(0, 2, 23, 280, 3100, 1.26);
                s.mode(4, 86, 56, 0.78, 69);
                s.air(8, 5, 54, 76, 570, 2.32);
                s.mode(53, 73, 82, 0.83, 103);
                s.air(51, 4, 37, 110, 1320, 1.67);
                s.air(98, 17, 58, 1050, 6300, 0.28);
                break;
            case 'jump':
                s.mode(2, 156, 24, 0.45, 67);
                s.air(0, 7, 21, 310, 2400, 1.36);
                s.air(14, 50, 35, 470, 1830, 1.13, 2.8);
                break;
            case 'land':
            case 'step':
                s.mode(1, 126, 24, 0.63, 98);
                s.air(0, 3, 15, 180, 1160, 1.48);
                s.air(8, 6, 19, 1160, 4600, 0.42);
                if (id === 'land') {
                    s.mode(33, 101, 31, 0.58, 88);
                    s.air(32, 2, 21, 85, 1070, 1.61);
                }
                break;
            case 'bell':
            case 'ko': {
                const end = id === 'ko';
                // Inharmonic paired steel modes create a beating ring, not a note sequence.
                const hz = end ? 332 : 586;
                const decay = end ? 370 : 245;
                s.air(0, 1, 9, 730, 6500, 1.45);
                s.mode(1, hz, decay, 0.47);
                s.mode(1, hz + 5.3, decay * 0.87, 0.23);
                s.mode(1, hz * 1.51, decay * 0.77, 0.44);
                s.mode(2, hz * 2.32, decay * 0.62, 0.4);
                s.mode(1, hz * 3.76, decay * 0.48, 0.28);
                s.mode(1, hz * 5.43, decay * 0.21, 0.24, 34);
                s.mode(2, hz * 7.82, decay * 0.18, 0.18);
                if (end) s.mode(1, 110, 86, 0.74, 73);
                break;
            }
            case 'select':
                s.mode(0, 548, 12, 0.41, 120, 6);
                s.mode(1, 1137, 8, 0.26);
                s.air(0, 1, 6, 660, 5000, 0.88);
                break;
            case 'stamp':
                s.air(0, 1, 8, 640, 6500, 1.05);
                s.mode(1, 287, 30, 0.77, 45);
                s.mode(2, 633, 17, 0.58);
                s.mode(3, 137, 43, 0.76, 49);
                s.air(27, 4, 29, 370, 2120, 0.61);
                break;
        }
    }
}
