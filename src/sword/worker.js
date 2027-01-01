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
        if (type === 'reset' || type === 'spar') {
            const mode = lab.mode;
            const sparring = type === 'spar' ? value : lab.blades.length === 2;
            lab.world.free();
            sent = new WeakSet();
            lab = new SwordLab({ sparring });
            lab.mode = mode;
            move.setScalar(0);
        }
    };
    let sent = new WeakSet();
    let last = performance.now(),
        credit = 0;
    setInterval(() => {
        const now = performance.now();
        credit += (Math.min(80, now - last) * HZ) / 1000;
        last = now;
        if (credit < 1) return;
        while (credit >= 1) {
            if (lab.cut?.finished) {
                const next = new SwordLab({ sparring: lab.blades.length === 2 });
                next.mode = lab.mode;
                next.score = lab.score;
                next.serial = lab.serial;
                next.clock = (Math.floor(lab.clock / (HZ * 2)) + 1) * HZ * 2;
                lab.world.free();
                lab = next;
                sent = new WeakSet();
            }
            lab.step(move);
            credit -= lab.cut && !lab.pause && lab.cut.age < 0.24 * HZ ? 2 : 1;
        }
        const snap = lab.snapshot();
        // Geometry is sent only at fracture time. Keep the live half in
        // the worker so another cut starts with the already injured mesh.
        for (const [source, target] of [[lab.cut, snap.cut], ...lab.wounds.map((w, i) => [w, snap.wounds[i]])]) {
            if (source && target && !sent.has(source)) {
                sent.add(source);
                target.surfaces = source.surfaces;
            }
        }
        self.postMessage(snap);
    }, 1000 / 60);
}).catch((error) => {
    setTimeout(() => {
        throw error;
    });
});
