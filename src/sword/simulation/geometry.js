// Physical blade reach and visible edge share one geometry definition.
// Rapier's collision capsule and the fruit's rind use the same edge length.
export class BladeGeometry {
    static length = 1.06;
    static guard = 0.1;
    static width = 0.047;
    static thickness = 0.04;
    static get center() {
        return (this.length + this.guard) / 2;
    }
    static get edgeLength() {
        return this.length - this.guard;
    }
}
