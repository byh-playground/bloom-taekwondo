// Only the browser's away-side view is rotated. Both Workers still run the
// same canonical blue/red world, physics and rollback input bytes.
export class DuelPerspective {
    static #point(p) {
        return { ...p, x: -p.x, z: -p.z };
    }

    static #last(last) {
        if (!last?.impact) return last;
        const view = { ...last, impact: this.#point(last.impact) };
        if (last.incoming) view.incoming = this.#point(last.incoming);
        return view;
    }
    static #swap(side) {
        return side === 'player' ? 'opponent' : side === 'opponent' ? 'player' : side;
    }
    static #match(match) {
        const { ring, replay } = match;
        return {
            ...match,
            ...(replay && {
                replay: {
                    ...replay,
                    attacker: this.#swap(replay.attacker),
                    impact: this.#point(replay.impact),
                    frames: replay.frames.map((f) => this.view(f, true)),
                },
            }),
            playerHealth: match.opponentHealth,
            opponentHealth: match.playerHealth,
            winner: this.#swap(match.winner),
            ...(ring && {
                ring: {
                    ...ring,
                    playerOutside: ring.opponentOutside,
                    opponentOutside: ring.playerOutside,
                    playerFalling: ring.opponentFalling,
                    opponentFalling: ring.playerFalling,
                    loss: this.#swap(ring.loss),
                    point: ring.point && this.#point(ring.point),
                },
            }),
        };
    }
    static confirmed(stable, away) {
        if (!away) return stable;
        const { opponent, match, contactPose, ...own } = stable;
        return {
            ...opponent,
            ...(contactPose && {
                contactPose: {
                    ...this.#body(contactPose.opponent),
                    clock: contactPose.clock,
                    opponent: this.#body(contactPose),
                },
            }),
            last: this.#last(opponent.last),
            opponent: { ...own, last: this.#last(own.last) },
            match: this.#match(match),
        };
    }
    static #body(body) {
        const { root, bag, parts, last } = body;
        return {
            ...body,
            root: [-root[0], root[1], -root[2]],
            bag: this.#point(bag),
            parts: parts.map(([p, q]) => [
                this.#point(p),
                // Left-multiply by a 180-degree rotation around +Y.
                { x: q.z, y: q.w, z: -q.x, w: -q.y },
            ]),
            last: this.#last(last),
        };
    }

    static view(frame, away) {
        if (!away) return frame;
        const { opponent, match, net, ...blue } = frame;
        return {
            ...this.#body(opponent),
            opponent: this.#body(blue),
            redSeat: true,
            net,
            targetPoise: blue.poise,
            match: this.#match(match),
        };
    }

    static command(command, away) {
        if (!away) return command;
        return {
            ...command,
            x: -command.x,
            z: -command.z,
            attack: command.attack ? { ...command.attack, target: this.#point(command.attack.target) } : command.attack,
        };
    }
}
