import { Vector3 } from 'three';

// Screen right is reversed between the two shoulder cameras.
export class Seat {
    move = new Vector3();
    constructor(index) {
        this.index = index;
        this.sign = index ? -1 : 1;
    }
    apply(world, { type, value }) {
        if (type === 'move' && Number.isFinite(value?.x) && Number.isFinite(value.z)) {
            this.move.set(this.sign * value.x, 0, value.z).clampLength(0, 1);
        }
        if (type !== 'blade' || !value) return;
        const { kind, point } = value;
        if (kind === 'hover') {
            if (
                !point ||
                ![point.x, point.y, point.rayX, point.rayY].every((n) => Number.isFinite(n) && Math.abs(n) < 64)
            )
                return;
            world.input(
                kind,
                { x: this.sign * point.x, y: point.y, rayX: this.sign * point.rayX, rayY: point.rayY },
                this.index,
            );
        } else if (['cancel', 'light', 'heavy'].includes(kind)) world.input(kind, null, this.index);
    }
}
