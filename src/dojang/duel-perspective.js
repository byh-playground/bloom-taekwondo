// Only the browser's away-side view is rotated. Both Workers still run the
// same canonical blue/red world, physics and rollback input bytes.
export class DuelPerspective {
    static #point(p) {
        return { ...p, x: -p.x, z: -p.z };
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
            last: last?.impact ? { ...last, impact: this.#point(last.impact) } : last,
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
            match: {
                ...match,
                playerHealth: match.opponentHealth,
                opponentHealth: match.playerHealth,
                winner: match.winner === 'player' ? 'opponent' : match.winner === 'opponent' ? 'player' : match.winner,
            },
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
