import { localStorageAdapter } from '../../sdk/save.js';

// Different opponents teach the same action. The two input layouts and the bag
// teach different actions. Each bit of help is acknowledged independently.
export class IntroHints {
    #seen = new Set();
    #store;
    #fadeAt = null;
    #target;
    #cue;
    #touch;
    #keyboard;
    #moves;
    #ready = false;
    #saving = false;
    constructor(element) {
        this.#cue = element('cue');
        this.#touch = element('touch').querySelector('span');
        this.#keyboard = document.querySelector('footer');
        this.#moves = element('next-moves');
        this.#load();
    }
    async #load() {
        try {
            this.#store = localStorageAdapter({ prefix: 'bloom-taekwondo/' });
            const list = await this.#store.transact('hints', (data) => ({ value: data }));
            if (Array.isArray(list)) this.#seen = new Set(list);
        } catch {
            // Private browsing can block storage. Still suppress repeats in this window.
            this.#store = null;
        }
        this.#ready = true;
    }
    #remember(key) {
        if (!key || this.#seen.has(key)) return;
        this.#seen.add(key);
        if (!this.#store || this.#saving) return;
        this.#saving = true;
        queueMicrotask(() => {
            this.#saving = false;
            this.#store
                .transact('hints', (data) => ({
                    value: [...new Set([...(Array.isArray(data) ? data : []), ...this.#seen])],
                    write: true,
                }))
                .catch(() => {
                    this.#store = null;
                });
        });
    }
    cuePlaced() {
        this.#remember(this.#target);
    }
    reset(mode) {
        this.dismiss();
        if (mode !== 'main') {
            this.#target =
                mode === 'ring'
                    ? 'cliff'
                    : mode === 'moving'
                      ? 'arcade-chase'
                      : mode === 'break'
                        ? 'boards'
                        : mode === 'practice'
                          ? 'bag'
                          : 'opponent';
            this.#fadeAt = undefined;
        }
    }
    dismiss() {
        this.#fadeAt = null;
        this.#target = null;
        this.#cue.hidden = true;
        delete document.body.dataset.controlHints;
        delete document.body.dataset.chainIntro;
    }
    update(f, practice, mark) {
        if (!this.#ready || this.#fadeAt === null) return;
        if (f.demo || (f.match && f.match.phase !== 'fighting')) {
            this.dismiss();
            return;
        }
        if (this.#fadeAt === undefined) {
            this.#fadeAt = f.clock + 3;
            if (this.#seen.has(this.#target)) this.#target = null;
            this.#keyboard.hidden = this.#seen.has('keyboard');
            this.#touch.hidden = this.#seen.has('touch');
            if (practice && !this.#seen.has('chain')) document.body.dataset.chainIntro = 'visible';
            document.body.dataset.controlHints = 'visible';
            // A layout may hide its footer (e.g. a short practice court).
            for (const [key, el] of [
                ['touch', this.#touch],
                ['keyboard', this.#keyboard],
                ['chain', this.#moves],
            ]) {
                if (
                    el.offsetWidth &&
                    getComputedStyle(el).visibility === 'visible' &&
                    (key !== 'chain' || (practice && !f.chain))
                )
                    this.#remember(key);
            }
        }
        if (f.last || mark) {
            this.#remember(this.#target);
            this.#target = null;
        }
        this.#cue.hidden = !this.#target || !!f.recovery;
        if (f.last || f.recovery) this.#fadeAt = Math.min(this.#fadeAt, f.clock);
        if (f.clock >= this.#fadeAt + 0.5) this.dismiss();
        else if (f.clock >= this.#fadeAt && document.body.dataset.controlHints !== 'fading')
            document.body.dataset.controlHints = 'fading';
    }
}
