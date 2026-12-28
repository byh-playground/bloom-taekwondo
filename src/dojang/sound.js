import theme from '../../assets/flower-step.mp3';
import { AudioPlayer, audioSettings } from '../../sdk/audio.js';
import { createSave, localStorageAdapter } from '../../sdk/save.js';
import { DojangFoley } from './foley.js';

const levels = { home: 0, pause: 0, fight: 0.32, tour: 0.48, result: 0.35 };

// One mix per document. Lock, voice limits and tab suspension belong to GameKit.
export class DojangSound {
    #player;
    #bed;
    #decoding;
    #base = 0;
    #level = 0;
    #settings;
    #closed = false;
    #controls;
    #variation = 0;
    #lastVolume = DojangFoley.config.volume;
    #scope = new AbortController();
    constructor() {
        this.#controls = [...document.querySelectorAll('[data-mixer]')];
        if (!globalThis.AudioBuffer || !(globalThis.AudioContext || globalThis.webkitAudioContext)) return;
        void this.#load();
    }
    async #load() {
        const config = {
            ...DojangFoley.config,
            categories: { ...DojangFoley.config.categories, music: { volume: 1, max: 1, gapMs: 0, priority: 0 } },
            beds: { flower: { category: 'music', layers: [{ kind: 'buffer', bufferId: 'flower', gain: 1 }] } },
        };
        const settings = audioSettings(config);
        try {
            this.#settings = createSave({
                ...settings,
                version: 2,
                migrate: {
                    1: (data) => ({ ...data, categories: { ...settings.create().categories, ...data.categories } }),
                },
                adapter: localStorageAdapter({ prefix: 'bloom-taekwondo/' }),
            });
            await this.#settings.load();
        } catch (error) {
            this.#settings?.dispose();
            this.#settings = null;
            this.#warn(error);
        }
        if (this.#closed) return;
        try {
            this.#player = new AudioPlayer({ ...config, settings: this.#settings, onSaveError: this.#warn });
            DojangFoley.prepare(this.#player);
        } catch (error) {
            console.warn('효과음을 준비할 수 없습니다.', error);
            this.#player?.dispose();
            this.#player = null;
            return;
        }
        const { signal } = this.#scope;
        for (const event of ['keydown', 'pointerdown', 'visibilitychange']) {
            document.addEventListener(event, this.#resume, { signal, capture: true });
        }
        for (const mixer of this.#controls) {
            mixer.querySelector('[data-music]')?.addEventListener(
                'click',
                () => {
                    const p = this.#player;
                    p.setCategoryVolume('music', p.categoryVolumes.get('music') ? 0 : 1);
                    this.#sync();
                },
                { signal },
            );
            mixer.hidden = false;
            const button = mixer.querySelector('button');
            const slider = mixer.querySelector('input');
            button.addEventListener('click', () => this.#toggle(), { signal });
            slider?.addEventListener(
                'input',
                () => {
                    const value = slider.valueAsNumber / 100;
                    this.#player.setVolume(value);
                    if (value && this.#player.muted) this.#player.setMuted(false);
                    this.#sync();
                },
                { signal },
            );
            slider?.addEventListener('change', () => this.play('pad', 0.7), { signal });
        }
        document.addEventListener(
            'keydown',
            (e) => {
                if (
                    e.code !== 'KeyM' ||
                    e.repeat ||
                    e.altKey ||
                    e.metaKey ||
                    e.ctrlKey ||
                    e.target.closest?.('input,textarea,[contenteditable]')
                )
                    return;
                this.#toggle();
            },
            { signal },
        );
        this.#sync();
        if (new URLSearchParams(location.search).get('debug') === '1') {
            window.dojangSound = () => ({ ...this.#player.snapshot(), ...this.#player.meter() });
        }
    }
    // GameKit owns the gesture lock and suspends the same context on tab changes.
    #resume = async () => {
        const p = this.#player;
        if (!p?.context || document.hidden || this.#closed) return;
        if (p.context.state !== 'running' && !(await p.unlock())) return;
        if (!this.#level || this.#bed || p.muted || !p.volume || !p.categoryVolumes.get('music')) return;
        this.#decoding ??= p.context
            .decodeAudioData(theme.slice().buffer)
            .then((buffer) => {
                if (!this.#closed) p.setBuffer('flower', buffer);
                return true;
            })
            .catch((error) => {
                console.warn('배경음악을 읽을 수 없습니다.', error);
                return false;
            });
        if ((await this.#decoding) && !this.#closed && this.#level && !this.#bed) {
            this.#bed = p.startBed('flower', { level: this.#level, fadeMs: 180 });
        }
    };
    score(scene) {
        this.#base = levels[scene];
        this.filmLevel();
    }
    filmLevel(level = this.#base) {
        if (level === this.#level) return;
        this.#level = level;
        if (!level) {
            this.#bed?.stop(110);
            this.#bed = null;
        } else if (this.#bed) this.#bed.setLevel(level, 170);
        else void this.#resume();
    }
    #warn = (error) => console.warn('이 기기에 음량을 저장하지 못했습니다.', error);
    #sync() {
        const { volume, muted } = this.#player;
        if (volume > 0) this.#lastVolume = volume;
        const silent = muted || volume === 0;
        if (!silent && !this.#bed) void this.#resume();
        for (const mixer of this.#controls) {
            const button = mixer.querySelector('button');
            button.setAttribute('aria-pressed', String(silent));
            const music = mixer.querySelector('[data-music]');
            if (music) {
                const off = !this.#player.categoryVolumes.get('music');
                music.setAttribute('aria-pressed', String(off));
                music.title = off ? '배경음악 켜기' : '배경음악 끄기';
            }
            button.title = silent ? '소리 켜기 (M)' : '소리 끄기 (M)';
            const slider = mixer.querySelector('input');
            if (slider) slider.value = Math.round(volume * 100);
        }
    }
    #toggle() {
        const p = this.#player;
        if (p.volume === 0) p.setVolume(this.#lastVolume);
        else if (!p.muted) {
            p.setMuted(true);
            this.#sync();
            return;
        }
        p.setMuted(false);
        this.#sync();
        if (!document.querySelector(':is(#tour-film,#result-film):not([hidden])')) this.play('select', 0.68);
    }
    play(id, strength = 1, pan = 0) {
        if (!this.#player || document.hidden) return;
        const fixed = id === 'bell' || id === 'ko' || id === 'stamp';
        const cents = fixed ? 0 : [0, 39, -48, 21, -23, 57, -14][this.#variation++ % 7];
        return this.#player.start(id, strength, { pan: Math.max(-0.8, Math.min(0.8, pan)), detune: cents });
    }
    stop() {
        this.#player?.stopAll();
    }
    dispose() {
        this.#closed = true;
        this.#scope.abort();
        this.#player?.dispose();
        this.#settings?.dispose();
        delete window.dojangSound;
    }
}
