import {
    CanvasTexture,
    Mesh,
    MeshBasicMaterial,
    PlaneGeometry,
    Quaternion,
    Vector3,
    SRGBColorSpace,
    MathUtils,
} from 'three';

export class HitExpression {
    #lastDown = -Infinity;
    light = 0;
    heavy = 0;
    spiral = 0;
    ko = false;

    reset() {
        this.#lastDown = -Infinity;
        this.light = this.heavy = this.spiral = 0;
        this.ko = false;
    }
    sample(clock, recovery, knockout, age, kind) {
        this.ko = knockout;
        if (recovery === 'fall') this.#lastDown = clock;
        this.spiral = knockout ? 0 : 1 - MathUtils.smoothstep(clock - this.#lastDown, 0, 0.28);
        const hit = knockout ? 0 : 1 - this.spiral;
        this.light = kind === 'light' ? hit * (1 - MathUtils.smoothstep(age, 0.085, 0.32)) : 0;
        this.heavy = kind === 'heavy' ? hit * (1 - MathUtils.smoothstep(age, 0.14, 0.5)) : 0;
    }
}

export class FighterEyes {
    static attach(side, ball) {
        const white = ball(0.083, 0xfffaf1);
        white.userData.whiteSide = side;
        const pupil = ball(0.023, 0x11182e);
        pupil.scale.y = 1.1;
        pupil.userData.eyeSide = side;
    }
    static marks() {
        const make = (draw) => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 128;
            const ctx = canvas.getContext('2d');
            ctx.translate(64, 64);
            ctx.strokeStyle = '#101932';
            ctx.lineWidth = 17;
            ctx.lineJoin = ctx.lineCap = 'round';
            ctx.beginPath();
            draw(ctx);
            ctx.stroke();
            const map = new CanvasTexture(canvas);
            map.colorSpace = SRGBColorSpace;
            return map;
        };
        return {
            ko: make((ctx) => {
                ctx.moveTo(-37, -37);
                ctx.lineTo(37, 37);
                ctx.moveTo(-37, 37);
                ctx.lineTo(37, -37);
            }),
            spiral: make((ctx) => {
                ctx.lineWidth = 12;
                for (let i = 0; i <= 100; i++) {
                    const t = i * 0.116,
                        r = 3 + 0.49 * i;
                    ctx.lineTo(r * Math.cos(t), r * Math.sin(t));
                }
            }),
            squeeze: make((ctx) => {
                ctx.moveTo(29, -33);
                ctx.lineTo(-28, 0);
                ctx.lineTo(29, 33);
            }),
        };
    }
    #popSide = 1;
    #head;
    #eyes;
    #marks;
    #view = new Quaternion();
    #toward = new Vector3();
    #gaze = new Vector3();
    #expression = new HitExpression();
    constructor(head, marks) {
        this.#head = head;
        this.#marks = marks;
        const plane = new PlaneGeometry(0.142, 0.142);
        this.#eyes = [-1, 1].map((side) => {
            const white = head.children.find((m) => m.userData.whiteSide === side);
            const pupil = head.children.find((m) => m.userData.eyeSide === side);
            const mark = new Mesh(
                plane,
                new MeshBasicMaterial({ map: marks.ko, transparent: true, depthWrite: false }),
            );
            mark.visible = false;
            head.add(mark);
            return { side, white, pupil, mark };
        });
    }
    reset() {
        this.#expression.reset();
    }
    paint(camera, clock, fighter, health, incoming) {
        const face = this.#expression;
        // Practice pushes have no attacker. Bag hits never feed back onto the kicker.
        const wasHeavy = face.heavy > 0;
        face.sample(
            clock,
            fighter.recovery,
            health === 0,
            incoming?.age ?? fighter.sincePush ?? Infinity,
            incoming?.kind ?? 'heavy',
        );
        const view = this.#view.copy(this.#head.quaternion).invert().multiply(camera.quaternion);
        const toward = this.#toward.set(0, 0, 1).applyQuaternion(view);
        // Keep the same eye enlarged even if the head turns during recoil.
        if (face.heavy && !wasHeavy) this.#popSide = toward.z >= 0 ? 1 : -1;
        const gaze = this.#gaze.copy(toward).multiplyScalar(0.68);
        gaze.x += 1;
        gaze.setLength(0.077);
        for (const { side, white, pupil, mark } of this.#eyes) {
            const near = side === this.#popSide;
            const pop = near ? face.heavy : 0;
            const squeeze = near ? 0 : face.heavy;
            const width = 1 + 0.18 * face.light + 0.42 * pop - 0.12 * squeeze;
            const height = 1.06 * (1 - 0.58 * face.light + 0.42 * pop - 0.16 * squeeze);
            white.position.set(0.177 + 0.028 * pop, 0.007, side * (0.081 + 0.012 * pop));
            white.scale.set(width, height, width);
            const ink = face.ko ? 1 : Math.max(face.spiral, squeeze);
            const size = (1 - MathUtils.smoothstep(ink, 0, 0.58)) * (1 - 0.35 * pop);
            pupil.visible = size > 0.01;
            pupil.scale.set(size, size * 1.1 * (1 - 0.44 * face.light), size);
            pupil.position.copy(gaze).multiply(white.scale).add(white.position);
            mark.visible = ink > 0.35;
            if (mark.visible) {
                mark.material.map = face.ko ? this.#marks.ko : face.spiral ? this.#marks.spiral : this.#marks.squeeze;
                mark.material.opacity = MathUtils.smoothstep(ink, 0.35, 0.92);
                mark.quaternion.copy(view);
                mark.position.copy(white.position).addScaledVector(toward, 0.09 * width);
                mark.scale.setScalar(width * (0.68 + 0.32 * ink));
            }
        }
    }
}
