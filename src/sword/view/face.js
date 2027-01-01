import { Group, Mesh, MeshStandardMaterial, SphereGeometry, Quaternion, Vector3 } from 'three';
import { FighterEyes } from '../../shared/character/eyes.js';

// Keep expressions separate from the slice geometry and its material indices.
export class SwordFace {
    static marks = FighterEyes.marks();
    head = new Group();
    rotation = new Quaternion();
    offset = new Vector3();
    constructor(scene, index) {
        this.index = index;
        const head = this.head;
        scene.add(head);
        head.scale.setScalar(0.76);
        for (const side of [-1, 1])
            FighterEyes.attach(side, (radius, color) => {
                const mesh = new Mesh(new SphereGeometry(radius, 20, 14), new MeshStandardMaterial({ color }));
                head.add(mesh);
                return mesh;
            });
        this.eyes = new FighterEyes(head, SwordFace.marks);
    }
    paint(camera, state) {
        const { index: i, head } = this;
        const [position, q] = state.players[i][2];
        head.position.copy(position);
        head.quaternion.copy(q);
        const ko = state.cut?.victim === i;
        head.visible = !ko || !!state.cut.head;
        if (ko && head.visible) {
            const [side, bone] = state.cut.head;
            const [p, rotation, center] = state.cut.transforms[side][bone];
            this.rotation.copy(rotation);
            head.position.sub(center).applyQuaternion(this.rotation).add(p);
            head.quaternion.premultiply(this.rotation);
        }
        head.position.add(this.offset.set(0, 0.04, 0).applyQuaternion(head.quaternion));
        if (state.tick < this.last) this.eyes.reset();
        this.last = state.tick;
        this.eyes.paint(
            camera,
            state.tick / 60,
            { recovery: state.recoveries[i] },
            ko ? 0 : 1,
            state.result?.victim === i ? state.result : null,
        );
    }
}
