import * as T from 'three';
import { RingScene } from '../../dojang/ring-scene.js';

// Sword snapshots retain their own simulation format. Adapt only at the
// presentation boundary, so both games use the same cliff, cues and fall camera.
export class RingPose {
    static from(frame) {
        const body = (i) => {
            const parts = frame.players[i];
            const p = parts[0][0];
            const blade = i ? frame.opponent : frame;
            return { ...blade, parts, root: [p.x, p.y, p.z], recovery: !!frame.recoveries?.[i] };
        };
        return {
            ...body(0),
            opponent: body(1),
            clock: frame.tick / 60,
            match: { ring: frame.ring },
            snapshot: frame,
        };
    }
}

class RingMeshBuilder {
    mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
        const mesh = new T.Mesh(geometry, material);
        mesh.position.set(x, y, z);
        mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    }
}

export class SwordRingView {
    #view;
    #scene;
    #prepared = false;
    #focus = new T.Vector3();
    #offset = new T.Vector3();
    #projected = new T.Vector3();
    #pan = 0;
    #lastTime = 0;
    #clock = 0;
    #exitAt;
    get finishedFall() {
        return this.#exitAt !== undefined && performance.now() - this.#exitAt >= 125;
    }
    constructor(scene, hall) {
        this.#scene = scene;
        this.#view = new RingScene(scene, new RingMeshBuilder(), [hall]);
    }
    prepare(renderer, camera) {
        if (this.#prepared) return;
        this.#view.prepare(renderer);
        this.#view.select(true);
        renderer.compile(this.#scene, camera);
        this.#view.select(false);
        this.#prepared = true;
    }
    select(ring) {
        this.#view.select(ring);
    }
    paint(frame, camera, aspect, replay, heading) {
        const pose = RingPose.from(frame);
        let height;
        if (replay.camera) {
            height = replay.camera.frame(pose.clock, replay.cut, aspect, this.#focus, this.#offset);
        } else {
            height = this.#view.frame(pose, this.#focus, aspect, this.#offset, heading);
        }
        Object.assign(camera, {
            top: height / 2,
            bottom: -height / 2,
            left: (-height * aspect) / 2,
            right: (height * aspect) / 2,
        });
        camera.position.copy(this.#focus).add(this.#offset);
        camera.lookAt(this.#focus);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const now = performance.now();
        const dt = Math.min(0.075, Math.max(0, (now - this.#lastTime) / 1000));
        this.#lastTime = now;
        if (pose.clock < this.#clock || !frame.ended) {
            this.#pan = 0;
            this.#exitAt = undefined;
        }
        this.#clock = pose.clock;
        if (frame.ended && ['player', 'opponent'].includes(frame.ring.loss)) {
            const loser = frame.ring.loss === 'player' ? pose : pose.opponent;
            let top = -Infinity;
            for (const [p] of loser.parts) top = Math.max(top, this.#projected.copy(p).project(camera).y);
            top = Math.max(top, this.#projected.copy(loser.tip).project(camera).y);
            const remaining = (top + 1) * 0.5 + 0.3 / height;
            // Same exit pan as Taekwondo: display-only camera motion, no new physics.
            this.#pan += Math.min(Math.max(0, remaining - this.#pan), dt * 1.8);
            if (remaining <= this.#pan + 0.001) this.#exitAt ??= now;
            camera.translateY(this.#pan * height);
            camera.updateMatrixWorld();
        } else if (frame.ended) this.#exitAt ??= now;
        this.#view.paint(pose, camera);
    }
}
