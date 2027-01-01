import { SwordLab, HZ, READY } from './sim.js';
import { Vector3 } from 'three';
READY.then(() => {
    let lab = new SwordLab();
    const move = new Vector3();
    self.onmessage = ({ data: { type, value } }) => {
        if (type === 'mode') lab.mode = value;
        if (type === 'pose') lab.place(value);
        if (type === 'attack') lab.strike(value);
        if (type === 'move') move.copy(value);
        if (type === 'reset') {
            const mode = lab.mode;
            lab.world.free();
            lab = new SwordLab();
            lab.mode = mode;
            move.setScalar(0);
        }
    };
    let last = performance.now(),
        credit = 0;
    setInterval(() => {
        const now = performance.now();
        credit += (Math.min(80, now - last) * HZ) / 1000;
        last = now;
        if (credit < 1) return;
        while (credit >= 1) {
            lab.step(move);
            credit--;
        }
        self.postMessage(lab.snapshot());
    }, 1000 / 60);
}).catch((error) => {
    setTimeout(() => {
        throw error;
    });
});
