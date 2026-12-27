// 8-byte header + compact metadata + exactly 28 bytes per physical joint (3+4 float32).
export class DuelFrame {
    static #encoder = new TextEncoder();
    static #decoder = new TextDecoder();
    static pack(seq, frame) {
        const {
            parts: blue,
            opponent: { parts: red, ...other },
            ...metadata
        } = frame;
        const meta = DuelFrame.#encoder.encode(JSON.stringify({ ...metadata, opponent: other }));
        if (blue.length !== red.length || !blue.length || blue.length > 64 || meta.length > 16384)
            throw new RangeError('duel pose bounds');
        const out = new Uint8Array(8 + meta.length + 2 * blue.length * 28);
        const d = new DataView(out.buffer);
        out[0] = 0xd1;
        out[1] = blue.length;
        d.setUint32(2, seq, true);
        d.setUint16(6, meta.length, true);
        out.set(meta, 8);
        let i = 8 + meta.length;
        for (const body of [blue, red])
            for (const [p, q] of body)
                for (const n of [p.x, p.y, p.z, q.x, q.y, q.z, q.w]) {
                    d.setFloat32(i, n, true);
                    i += 4;
                }
        return out;
    }
    static unpack(buf) {
        if (buf.length < 8 || buf[0] !== 0xd1) return null;
        const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength),
            count = buf[1],
            seq = d.getUint32(2, true),
            size = d.getUint16(6, true);
        if (!count || count > 64 || size > 16384 || buf.length !== 8 + size + count * 56) return null;
        const f = JSON.parse(DuelFrame.#decoder.decode(buf.subarray(8, 8 + size)));
        let i = 8 + size;
        const n = () => {
            const value = d.getFloat32(i, true);
            i += 4;
            return value;
        };
        for (const side of [f, f.opponent])
            side.parts = Array.from({ length: count }, () => [
                { x: n(), y: n(), z: n() },
                { x: n(), y: n(), z: n(), w: n() },
            ]);
        return { t: 'state', seq, f };
    }
}
