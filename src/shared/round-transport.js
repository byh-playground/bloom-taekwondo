// A room outlives its rollback session. GameKit's carrier uses byte 5 to
// choose the channel and allows no extra bytes on a full snapshot chunk.
// Reuse the reserved 16-bit wire tag (zero on standalone createSession).
export function roundTransport(carrier, round) {
    return {
        state: carrier.state,
        subscribeStatus: (fn) => carrier.subscribeStatus?.(fn),
        send(bytes) {
            if (!round) return carrier.send(bytes);
            const packet = bytes.slice();
            new DataView(packet.buffer).setUint16(6, round, true);
            return carrier.send(packet);
        },
        subscribe(fn) {
            return carrier.subscribe((bytes) => {
                if (bytes.length < 12 || new DataView(bytes.buffer, bytes.byteOffset).getUint16(6, true) !== round)
                    return;
                if (!round) return fn(bytes);
                const packet = bytes.slice();
                packet[6] = packet[7] = 0;
                fn(packet);
            });
        },
    };
}
