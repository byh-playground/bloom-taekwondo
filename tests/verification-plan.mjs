import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

// Keys are also the inventory for the manual full regression. A change can
// exercise more than one boundary (e.g. a replay on both online seats).
const suites = {
    smoke: [],
    response: [/^src\/shared\/duel-profile/, /^tests\/duel-network/],
    'judo-online': [/^src\/shared\/duel-profile/, /^src\/judo\//],
    'sword-online': [new RegExp('^src/(sword|shared)/')],
    'showcase-effects': [/^src\/(judo|sword)\//],
    'sword-touch': [/^src\/sword\//],
    'sword-fruit': [/^src\/sword\//],
    'sword-ring': [/^src\/sword\//],
    'sword-ring-online': [/^src\/sword\//],
    pwa: [/^sdk\/(browser-build|pwa|loader)/, /^assets\/(icon|share)\./, /^build\.mjs$/, /\/installation\.js$/],
    feedback: [
        /^sdk\/particles\.js$/,
        /^assets\/.*\.mp3$/,
        /\/(foley|sound|impact-art|impact-particles|match-feel|strike-effects|kick-trace)\.js$/,
    ],
    health: [/\/(dojang-hud|spatial-hud|match-feel|combat|recovery|simulation)\.js$/],
    expansion: [/\/(board[^/]*|cliff-[^/]+|ring-[^/]+|rack-travel|sliding-rack|chase-view)\.js$/],
    tour: [/^(assets\/tour|src\/opening)\//, /\/(tour|rivals)\.(js|css)$/],
    controls: [
        /^sdk\/(input|navigation)/,
        /^index\.html$/,
        /\/(dojo|dojang-input|dojang-hud|intro-hints|spatial-hud|input-[^/]+)\.js$/,
    ],
    'online-rematch': [
        /^sdk\/(transport|rollback|netcode|deterministic)/,
        /\/(online-[^/]+|duel-[^/]+|[^/]*replay[^/]*|ring-match|frame-codec)\.js$/,
        /^tests\/online-fixture\.mjs$/,
    ],
    'online-invite': [/\/(friend-invites|online-room)\.js$/, /^tests\/online-fixture\.mjs$/],
    canvas: [/\/(software|scene|dobok|eyes|rig)\.js$/],
    host: [
        /^sdk\/(simulation|simloop|input|interpolation)/,
        /^build\.mjs$/,
        /\/(runtime|frame-codec|dojang-host|local-[^/]+|input-[^/]+|lobby-scenario|showcase)\.js$/,
    ],
    dojang: [/^tests\/presentation-fixture\.mjs$/],
};

export class VerificationPlan {
    static changed(base = process.env.BASE_SHA || 'origin/main') {
        const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
        // Compare from the fork point, keeping both sides of renames. Also
        // include staged, unstaged and new files when run before committing.
        const fork = git('merge-base', base, 'HEAD');
        const files = git('diff', '--name-only', '--no-renames', '-z', fork, '--');
        const added = git('ls-files', '--others', '--exclude-standard', '-z');
        return (files + added).split('\0').filter(Boolean);
    }
    // A routine release changes both version fields without changing training.
    static trainingInputs(text, file) {
        const pkg = JSON.parse(text);
        if (file === 'package.json') return [pkg.engines, pkg.dependencies, pkg.devDependencies, pkg.scripts?.train];
        delete pkg.version;
        if (pkg.packages?.['']) delete pkg.packages[''].version;
        return pkg;
    }
    static retrain(files, base = process.env.BASE_SHA || 'origin/main') {
        for (const file of ['package.json', 'package-lock.json']) {
            if (!files.includes(file)) continue;
            const fork = execFileSync('git', ['merge-base', base, 'HEAD'], { encoding: 'utf8' }).trim();
            const previous = execFileSync('git', ['show', fork + ':' + file], { encoding: 'utf8' });
            if (
                !isDeepStrictEqual(
                    this.trainingInputs(previous, file),
                    this.trainingInputs(readFileSync(file, 'utf8'), file),
                )
            )
                return true;
        }
        return files.some(
            (file) =>
                /^(training\/|sdk\/|gamekit\.lock\.json$|src\/(controller\.json|rig\.js|clips\.js|taekwondo\.js)$|tests\/(targets|rivals)\.mjs$|tools\/physical-libm\.js$)/.test(
                    file,
                ) ||
                /\/dojang\/(simulation|combat|footwork|recovery|running-kick|advanced-motion|kick-curves|turn-frames|turn-pose|tactics|rivals|ring-match|rack-travel|sliding-rack|boards|board-arcade|board-spec)\.js$/.test(
                    file,
                ),
        );
    }
    static browser(mode, files = []) {
        if (!['smoke', 'changed', 'full'].includes(mode)) throw new Error('Unknown browser test mode: ' + mode);
        const selected = [];
        for (const [name, patterns] of Object.entries(suites)) {
            const file = name === 'canvas' ? 'canvas.mjs' : name + '.browser.mjs';
            const direct = files.includes('tests/' + file);
            if (
                mode === 'full' ||
                name === 'smoke' ||
                (mode === 'changed' && (direct || files.some((path) => patterns.some((pattern) => pattern.test(path)))))
            ) {
                const args = name === 'online-rematch' && mode === 'changed' && !direct ? ['--quick'] : [];
                selected.push({ file, args });
            }
        }
        return selected;
    }
}
