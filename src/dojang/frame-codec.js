// Only presentation pose bytes cross the lossy lane; metadata is reliable.
export class DojangFrameCodec {
    static parts = 15;
    static bytes = 8 + 2 * (6 + 7 * this.parts) * 8;
    // The reliable lane delivers a terminal clip once. A later pose can
    // still need the same confirmed score but must never replay the clip.
    static scoreOnly(event) {
        if (!event.stable.match?.replay) return event;
        const match = { ...event.stable.match };
        delete match.replay;
        return { ...event, stable: { ...event.stable, match } };
    }
    static metadata(frame) {
        const metadata = { ...frame };
        delete metadata.root;
        delete metadata.bag;
        delete metadata.parts;
        if (frame.opponent) metadata.opponent = this.metadata(frame.opponent);
        return metadata;
    }
    static write(bytes, sequence, frame) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        view.setUint32(0, sequence, true);
        view.setUint32(4, frame.opponent ? 2 : 1, true);
        let offset = 8;
        const write = (value) => {
            view.setFloat64(offset, value, true);
            offset += 8;
        };
        for (const body of frame.opponent ? [frame, frame.opponent] : [frame]) {
            if (body.parts.length !== this.parts) throw new Error('Unexpected dojang rig pose');
            body.root.forEach(write);
            for (const key of ['x', 'y', 'z']) write(body.bag[key]);
            for (const [position, rotation] of body.parts) {
                for (const key of ['x', 'y', 'z']) write(position[key]);
                for (const key of ['x', 'y', 'z', 'w']) write(rotation[key]);
            }
        }
    }
    static read(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const sequence = view.getUint32(0, true);
        const count = view.getUint32(4, true);
        if (count !== 1 && count !== 2) throw new Error('Invalid dojang pose count');
        let offset = 8;
        const read = () => {
            const value = view.getFloat64(offset, true);
            offset += 8;
            return value;
        };
        const point = () => ({ x: read(), y: read(), z: read() });
        const bodies = Array.from({ length: count }, () => ({
            root: [read(), read(), read()],
            bag: point(),
            parts: Array.from({ length: this.parts }, () => [point(), { ...point(), w: read() }]),
        }));
        return { sequence, bodies };
    }
    static frame(metadata, bodies) {
        const { opponent, ...own } = metadata;
        if (!!opponent !== (bodies.length === 2)) throw new Error('Dojang frame metadata/pose mismatch');
        return { ...own, ...bodies[0], ...(opponent ? { opponent: { ...opponent, ...bodies[1] } } : {}) };
    }
}
