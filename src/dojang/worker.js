import { READY } from '../rig.js';
import { createDojang } from './simulation.js';
import { demonstration } from './showcase.js';
let game,
    preview,
    count = 0,
    mode = 'practice';
self.onmessage = async ({ data }) => {
    try {
        await READY;
        if (!game || data.reset || (data.mode && data.mode !== mode)) {
            game?.free();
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
        if (preview) {
            const state = game.advance({ dt: 0, x: 0, z: 0 });
            const take = preview.step(data.dt);
            self.postMessage({
                ...state,
                root: [-0.55, 0, 0],
                bag: { x: 1.13, y: 1.29, z: 0 },
                parts: take.parts,
                demo: take.label,
            });
        } else {
            // Main and Worker performance origins differ; compare their common
            // monotonic epoch at consumption, not at the previous physics tick.
            // The frame dt already accounts for elapsed simulation buffer time.
            if (data.attack && Number.isFinite(data.attack.sentAtMs)) {
                const transit = Math.max(0, (performance.timeOrigin + performance.now() - data.attack.sentAtMs) / 1000);
                data.attack = { ...data.attack, age: data.attack.age + transit };
            }
            self.postMessage(game.advance(data));
        }
    } catch (error) {
        self.postMessage({ error });
    }
};
