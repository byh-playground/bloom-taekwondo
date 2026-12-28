import { AudioPlayer, audioSettings } from '../../sdk/audio.js';
import { createSave, localStorageAdapter } from '../../sdk/save.js';
import { DojangFoley } from './foley.js';

// One mix per document. Lock, voice limits and tab suspension belong to GameKit.
export class DojangSound {
    #player;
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
        const config = DojangFoley.config;
        try {
            this.#settings = createSave({
                ...audioSettings(config),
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
        for (const mixer of this.#controls) {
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
    #warn = (error) => console.warn('이 기기에 음량을 저장하지 못했습니다.', error);
    #sync() {
        const { volume, muted } = this.#player;
        if (volume > 0) this.#lastVolume = volume;
        const silent = muted || volume === 0;
        for (const mixer of this.#controls) {
            const button = mixer.querySelector('button');
            button.setAttribute('aria-pressed', String(silent));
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
        if (!document.querySelector('#tour-film:not([hidden])')) this.play('select', 0.68);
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
