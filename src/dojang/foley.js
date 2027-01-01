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
    clap: ['prop', 190, 0.36],
    ceramic: ['prop', 200, 0.28],
    puff: ['prop', 435, 0.21],
    roll: ['prop', 850, 0.21],
    static: ['prop', 245, 0.17],
    lens: ['prop', 273, 0.32],
    glint: ['prop', 585, 0.22],
    skid: ['prop', 210, 0.24],
    patter: ['movement', 380, 0.29],
    tumble: ['prop', 246, 0.37],
    woodFlex: ['strike', 245, 0.75],
    woodCrack: ['strike', 66, 0.78],
    woodDouble: ['strike', 85, 0.86],
    woodCascade: ['strike', 104, 0.91],
    woodChips: ['floor', 360, 0.39],
    woodRecord: ['balance', 460, 0.7],
    woodClear: ['balance', 490, 0.95],
    rush: ['swing', 290, 0.32],
    plunge: ['floor', 930, 0.69],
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
            // A 66 ms wood crack can overlap four more before Web Audio retires it.
            // Keep the opening thud and chip voice inside the same overall ten-voice budget.
            strike: { volume: 1, max: 8, gapMs: 0, priority: 6 },
            balance: { volume: 1, max: 2, gapMs: 40, priority: 5 },
            floor: { volume: 1, max: 2, gapMs: 42, priority: 4 },
            movement: { volume: 1, max: 3, gapMs: 45, priority: 1 },
            signal: { volume: 1, max: 2, gapMs: 120, priority: 7 },
            prop: { volume: 1, max: 4, gapMs: 32, priority: 3 },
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
                const body = bag ? 92 : heavy ? 118 : 158;
                const tail = bag ? 59 : heavy ? 43 : 27;
                s.air(0, 1.4, bag ? 10 : 6, 1100, 8200, bag ? 0.83 : 1.64);
                s.air(1, 3, 17, 360, 2450, 1.45);
                if (!bag) s.air(4, 1, 11, 1900, 9200, heavy ? 1.67 : 0.97);
                s.mode(1, body, tail, bag ? 0.89 : 0.64, heavy ? 172 : 122, 9);
                s.mode(3, body * 1.86, tail * 0.66, 0.43, 45);
                s.mode(2, bag ? 497 : 756, 12, 0.24, 112, 5);
                s.air(6, 5, tail, 96, 760, 1.06, 0.48);
                if (heavy) {
                    // One sharp attack settles into the low resonance of the pad.
                    s.mode(5, 78, 78, 0.85, 68, 14);
                    s.air(9, 3, 24, 250, 1440, 0.48);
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
            case 'rush':
                s.air(0, 28, 54, 390, 3300, 0.83, 0.28);
                s.air(26, 51, 60, 120, 960, 1.7, 0.24);
                break;
            case 'plunge':
                // A scrape of stone followed by the rush of air over the lip.
                s.air(0, 2, 19, 620, 4400, 0.8);
                s.mode(3, 81, 88, 0.4, 105);
                s.air(0, 65, 160, 128, 1450, 1.85, 0.12);
                s.air(38, 170, 148, 560, 3650, 0.63, 0.08);
                s.air(150, 125, 130, 65, 680, 1.95, 0.22);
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
            case 'clap':
                // A single pair of gloved hands, with an empty room behind them.
                s.air(0, 1, 6, 710, 6600, 1.5);
                s.air(5, 1, 12, 1040, 8700, 1.16);
                s.mode(3, 478, 14, 0.44, 215, 3);
                s.air(51, 3, 27, 320, 2800, 0.32);
                break;
            case 'ceramic':
                // Hollow body, then the stopper rattles against the rim.
                s.air(0, 2, 9, 320, 4900, 1.2);
                s.mode(1, 371, 19, 0.76, 51, 6);
                s.mode(2, 856, 34, 0.29);
                s.mode(4, 2084, 39, 0.22);
                s.mode(41, 870, 16, 0.2);
                s.air(40, 1, 6, 1130, 6300, 0.66);
                break;
            case 'puff':
                s.mode(1, 118, 25, 0.5, 192, 15);
                s.air(0, 14, 68, 115, 1040, 1.66, 0.24);
                s.air(8, 27, 94, 970, 4800, 0.53, 0.27);
                break;
            case 'roll':
                // Foam dragged across the boards, rippling at the seams.
                s.air(0, 172, 188, 84, 605, 1.42);
                for (let i = 0; i < 8; i++) {
                    const at = 38 + i * 76;
                    const force = Math.sin(((i + 1) * Math.PI) / 9);
                    s.air(at, 22, 43, 412, 3160, 0.62 * force, 0.35);
                    s.mode(at, 96 + 4 * i, 24, 0.23 * force, 51);
                }
                break;
            case 'static':
                s.air(0, 1, 9, 860, 7800, 1.3);
                s.air(12, 9, 50, 310, 4600, 0.95);
                s.mode(0, 132, 49, 0.27);
                break;
            case 'lens':
                // Two small metal stops with a short focus motor in between.
                s.air(0, 1, 6, 770, 8100, 1.3);
                s.mode(0, 960, 10, 0.37);
                s.air(11, 48, 37, 810, 2400, 0.58, 0.45);
                s.mode(24, 433, 39, 0.13, 412, 32);
                s.air(125, 1, 9, 530, 6200, 1.14);
                s.mode(125, 445, 16, 0.49);
                break;
            case 'glint':
                s.air(0, 1, 8, 2200, 8300, 0.97);
                s.mode(0, 1622, 113, 0.46);
                s.mode(1, 1630, 79, 0.24);
                s.mode(2, 3668, 62, 0.28);
                s.mode(3, 5403, 47, 0.15);
                break;
            case 'skid':
                s.air(0, 12, 48, 450, 4600, 0.92, 0.31);
                s.mode(7, 684, 45, 0.32, 712, 52);
                s.mode(9, 1368, 38, 0.13, 1424, 52);
                break;
            case 'patter':
                // A staggered cluster uses just one voice even on a full mat.
                for (const at of [0, 53, 127, 157, 240]) {
                    s.mode(at, 166 + (at % 69), 17, 0.51, 96);
                    s.air(at, 2, 15, 270, 2700, 1.13);
                    s.air(at + 3, 4, 19, 1640, 7200, 0.38);
                }
                break;
            case 'tumble':
                s.mode(1, 132, 35, 0.65, 160, 13);
                s.air(0, 2, 18, 180, 2150, 1.37);
                s.air(22, 10, 35, 480, 3310, 0.71);
                s.mode(31, 103, 31, 0.42, 85);
                break;
            case 'woodFlex':
                // Pressure thump, the frame knocking, then flexing fibres.
                s.mode(0, 106, 41, 0.86, 184, 8);
                s.mode(1, 293, 33, 0.57, 100, 10);
                s.mode(1, 736, 15, 0.24, 183, 7);
                s.air(0, 0.7, 7, 470, 7000, 1.31);
                s.air(3, 5, 40, 105, 780, 1.46, 0.26);
                s.air(18, 4, 18, 1600, 3100, 0.39, 0.5);
                break;
            case 'woodCrack':
            case 'woodDouble':
            case 'woodCascade': {
                // Each short splinter has several independent fracture fronts.
                for (const at of id === 'woodCrack' ? [0] : id === 'woodDouble' ? [0, 19] : [0, 19, 38]) {
                    s.air(at, 0.4, 3.4, 1110, 10400, 2.54);
                    s.air(at + 1, 0.9, 8.6, 380, 3020, 2.13, 0.53);
                    s.air(at + 4, 0.25, 3.3, 2030, 9740, 1.63);
                    s.air(at + 8, 0.5, 4.3, 930, 8400, 0.93);
                    s.mode(at, 412 + at * 5, 13, 0.65, 280, 4);
                    s.mode(at + 3, 1430 + at * 8, 6, 0.44);
                    s.mode(at + 6, 862, 9, 0.28, 99, 7);
                }
                break;
            }
            case 'woodChips':
            case 'woodRecord':
            case 'woodClear':
                // A board half slaps the mat; smaller fragments bounce out of phase.
                for (const [at, hz, volume] of [
                    [165, 476, 0.4],
                    [189, 913, 0.24],
                    [231, 617, 0.2],
                    [272, 1043, 0.145],
                    [306, 847, 0.08],
                ]) {
                    s.mode(at, hz, 8, volume, 136, 4);
                    s.air(at, 0.3, 6, 1220, 7440, volume * 2.87);
                }
                if (id === 'woodClear') {
                    s.mode(0, 77, 72, 0.77, 149, 16);
                    s.air(0, 3, 44, 79, 1150, 1.79, 0.42);
                    s.air(6, 2, 20, 450, 7800, 1.45, 0.6);
                    s.mode(24, 383, 26, 0.38, 213, 9);
                }
                if (id !== 'woodChips') {
                    s.mode(37, 1843, 104, 0.41);
                    s.mode(38, 1854, 91, 0.33);
                    s.mode(40, 4072, 62, 0.13);
                    s.air(39, 9, 63, 2830, 7650, 0.19);
                }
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
