import { READY } from '../rig.js';
import { InputTiming } from './input-timing.js';
import { createDojang } from './simulation.js';
import { demonstration } from './showcase.js';
const timing = new InputTiming();
let game,
    preview,
    count = 0,
    mode = 'practice';
self.onmessage = async ({ data }) => {
    try {
        await READY;
        if (!game || data.reset || (data.mode && data.mode !== mode)) {
            game?.free();
            timing.reset();
            mode = data.mode ?? 'practice';
            game = createDojang({ mode });
        }
        if (
            preview &&
            (mode !== 'practice' ||
                data.reset ||
                preview.done ||
                data.show ||
                data.target ||
                data.attack ||
                data.jump ||
                data.push ||
                data.x ||
                data.z)
        ) {
            preview.dispose();
            preview = null;
        }
        if (data.show && mode === 'practice') {
            preview = demonstration(count++);
        }
        const consumed = performance.timeOrigin + performance.now();
        if (data.remote?.attack && Number.isFinite(data.sentAtMs)) {
            data.remote.attack.age += Math.max(0, consumed - data.sentAtMs) / 1000;
        }
        data = timing.consume(data, consumed);
        if (preview) {
            const state = game.advance({
                dt: 0,
                x: 0,
                z: 0,
                inputElapsed: data.inputElapsed,
                clearAttack: data.clearAttack,
            });
            const take = preview.step(data.dt);
            self.postMessage({
                ...state,
                root: [-0.55, 0, 0],
                bag: { x: 1.13, y: 1.29, z: 0 },
                parts: take.parts,
                demo: take.label,
            });
        } else {
            self.postMessage(game.advance(data));
        }
    } catch (error) {
        self.postMessage({ error });
    }
};
