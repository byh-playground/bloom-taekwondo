import { ActionState, createDOMInput, VirtualStick } from '../../sdk/input.js';
import { AttackBuffer } from './combat.js';

// Device collection/capture belongs to GameKit. This owner only defines dojang
// intent, the latest attack policy, and the game's virtual stick geometry.
export class DojangInput {
    static holdMs = 220;
    #axes = new VirtualStick({ radius: 0.29 });
    #actions = new ActionState();
    #attacks = new AttackBuffer();
    #device;
    #stickDevice;
    #unsubscribe;
    #ports;
    #stick;
    #pointerButtons = new Map();
    #samples = {};
    #push = null;
    #pushIndex = 0;
    #show = false;
    #cancelAttack = false;
    #clearing = false;
    #suppressMenu = (event) => event.preventDefault();
    constructor(canvas, stick, ports) {
        // The release can land on a result dialog instead of the original canvas.
        document.addEventListener('contextmenu', this.#suppressMenu, true);
        this.#ports = ports;
        this.#stick = stick;
        this.#device = createDOMInput({
            target: canvas,
            state: this.#actions,
            keys: {
                KeyA: 'left',
                KeyD: 'right',
                KeyW: 'forward',
                KeyS: 'back',
                Space: 'jump',
                Escape: 'pause',
                KeyP: 'pause',
                KeyR: 'reset',
                KeyQ: 'shove',
                KeyE: 'strong-shove',
            },
            pointerButtons: { 0: 'light-pointer', 2: 'heavy-pointer' },
            touchAction: 'none',
            excludeTarget: (target, event) => this.#exclude(target, event),
            gestures: {
                pointerType: 'touch',
                tap: 'light',
                hold: 'heavy',
                holdMs: DojangInput.holdMs,
                track: true,
            },
            onHoldChange: (point) => ports.preview(point, DojangInput.holdMs),
            onGesture: (event) => ports.aim(event, event.action),
            onPointer: (event) => this.#pointer(event),
            onRelease: () => {
                if (!this.#clearing) this.#ports.clear();
            },
        });
        this.#stickDevice = createDOMInput({
            target: stick,
            pointerButtons: { 0: 'stick' },
            touchAction: 'none',
            excludeTarget: () => !this.#ports.active(),
            onPointer: (event) => this.#stickPointer(event),
            onRelease: () => {
                if (!this.#clearing) this.#ports.clear();
            },
        });
        this.#unsubscribe = this.#actions.subscribe(({ action, kind }) => {
            if (['left', 'right', 'forward', 'back', 'jump'].includes(action)) queueMicrotask(() => ports.changed());
            if (kind !== 'pressed') return;
            // Avoid mutating ActionState reentrantly from its observer.
            if (action === 'pause') queueMicrotask(() => ports.pause());
            if (action === 'reset') queueMicrotask(() => ports.reset());
            if (action === 'shove') queueMicrotask(() => ports.shove(4.4));
            if (action === 'strong-shove') queueMicrotask(() => ports.shove(10));
        });
    }
    #exclude(target, event) {
        if (event.type === 'keydown' || event.type === 'keyup') {
            if (!this.#ports.inGame() || event.ctrlKey || event.altKey || event.metaKey) return true;
            if (event.code === 'Escape' || event.code === 'KeyP') return false;
            return !this.#ports.active() || (event.code === 'Space' && !!target.closest?.('button'));
        }
        return !this.#ports.active() || !!target.closest?.('button,input,textarea,select,a[href],[data-gamekit-ui]');
    }
    #pointer(event) {
        if (event.pointerType === 'touch') return;
        const { pointerId, type, buttons, active } = event;
        if (!active || type === 'up' || type === 'cancel') {
            this.#pointerButtons.delete(pointerId);
            return;
        }
        const previous = this.#pointerButtons.get(pointerId) ?? 0;
        this.#pointerButtons.set(pointerId, buttons);
        const pressed = buttons & ~previous;
        // Each pointer/chord button edge has its own target (not an aggregate
        // boolean), while GameKit owns capture and release.
        if (pressed & 1) this.#ports.aim(event, 'light');
        if (pressed & 2) this.#ports.aim(event, 'heavy');
    }
    #stickPointer(event) {
        if (!this.#axes.handle(event)) return;
        if (event.type === 'cancel') this.#cancelAttack = true;
        this.#stick.style.setProperty('--dx', this.#axes.x);
        this.#stick.style.setProperty('--dz', this.#axes.y);
        if (!this.#clearing) this.#ports.changed();
    }
    #sample(action) {
        const sample = (this.#samples[action] ??= {});
        this.#actions.sampleInto(action, sample);
        return sample;
    }
    attack(kind, target, now) {
        this.#attacks.put({ kind, target }, now / 1000);
    }
    peekAttack(now) {
        return this.#attacks.peek(now / 1000);
    }
    clearAttack() {
        this.#device.cancelGestures();
        this.#attacks.clear();
        this.#cancelAttack = true;
        this.#ports.changed();
    }
    jump() {
        this.#actions.pulse('jump');
    }
    show() {
        this.#show = true;
        this.#ports.changed();
    }
    shove(strength) {
        const angle = Math.PI + (this.#pushIndex * Math.PI) / 2;
        this.#push = { x: strength * Math.cos(angle), z: strength * Math.sin(angle) };
        this.#pushIndex = (this.#pushIndex + 1) % 4;
        this.#ports.changed();
    }
    resetCycle() {
        this.#pushIndex = 0;
    }
    sample(now, active) {
        return {
            x: active ? Number(this.#sample('right').held) - Number(this.#sample('left').held) + this.#axes.x : 0,
            z: active ? Number(this.#sample('back').held) - Number(this.#sample('forward').held) + this.#axes.y : 0,
            show: active && this.#show,
            push: active ? this.#push : null,
            jump: active && this.#sample('jump').pressed,
            clearAttack: this.#cancelAttack,
            attack: active ? this.peekAttack(now) : null,
        };
    }
    consume() {
        this.#push = null;
        this.#show = false;
        this.#attacks.clear();
        this.#cancelAttack = false;
        this.#actions.consume();
    }
    clear() {
        if (this.#clearing) return;
        this.#clearing = true;
        try {
            this.#device.releaseAll();
            this.#stickDevice.releaseAll();
            this.#pointerButtons.clear();
            this.consume();
            this.#cancelAttack = true;
        } finally {
            this.#clearing = false;
        }
        this.#ports.changed();
    }
    dispose() {
        this.#clearing = true;
        document.removeEventListener('contextmenu', this.#suppressMenu, true);
        this.#unsubscribe();
        this.#device.dispose();
        this.#stickDevice.dispose();
        this.#attacks.clear();
    }
}
