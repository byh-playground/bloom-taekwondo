import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
const dir = mkdtempSync('.training-');
const asset = dir + '/src/controller.json';
const env = { ...process.env, OPENBLAS_NUM_THREADS: '1', PYTHONPATH: resolve('sdk') };
function run(file, args = [], input, cwd = '.') {
    const py = file.endsWith('.py');
    return execFileSync(
        py ? process.env.PYTHON || 'python3' : process.execPath,
        [...(py ? ['-B'] : []), file, ...args],
        { cwd, env, input, maxBuffer: 64000000 },
    );
}
const fit = (name, input, args = []) => JSON.parse(run('training/tasks/' + name + '.py', args, input));
try {
    const body = dir + '/body.json',
        raw = dir + '/raw.json',
        tuned = dir + '/tuned.json';
    // Sample correction and pace against a stable continuous controller, independent of playback tuning.
    console.log(String(run('training/train.mjs', ['128', '12', body, '--calibration'])));
    const brain = { ...JSON.parse(readFileSync(body)), chamber: {}, guard: 0.28, gain: 0 };
    writeFileSync(raw, JSON.stringify(fit('target', run('training/samples.mjs'), ['80', '12000'])));
    console.log(String(run('training/policy.mjs', [raw, tuned])));
    brain.strike = fit('impact', run('training/impact.mjs', [tuned]), [tuned]);
    for (const name of ['footwork', 'reaction', 'recover']) brain[name] = fit(name);
    // Build a clean candidate with no dependency on any previously trained asset.
    for (const folder of ['src', 'sdk', 'tests', 'training'])
        cpSync(folder, dir + '/' + folder, { recursive: true, filter: (p) => !p.endsWith('.json') });
    const save = () => writeFileSync(asset, JSON.stringify(brain));
    save();
    brain.pace = fit('pace', run('training/collect-pace.mjs', [], undefined, dir));
    save();
    const measure = () => run('tests/targets.mjs', ['train'], undefined, dir);
    brain.correction = fit('accuracy', measure());
    let best = Infinity,
        winner;
    for (const gain of [0, 0.3, 0.6]) {
        brain.gain = gain;
        save();
        const rows = JSON.parse(measure());
        const loss = rows.reduce((s, r) => s + (r[2] === null ? 1 : Math.abs(r[2])), 0) / rows.length;
        console.log({ gain, loss });
        if (loss < best) {
            best = loss;
            winner = gain;
        }
    }
    // Only the phase network ships. Validate the assembled model before replacing the game asset.
    console.log(String(run('training/train.mjs', ['128', '12', body])));
    Object.assign(brain, JSON.parse(readFileSync(body)));
    brain.gain = winner;
    save();
    brain.chamber = JSON.parse(run('training/chamber.mjs', [], undefined, dir));
    save();
    for (const name of [
        'combat',
        'kick-aim',
        'dojang',
        'footwork.bench',
        'reaction.bench',
        'recovery.bench',
        'targets',
        'rivals',
    ])
        console.log(String(run('tests/' + name + '.mjs', [], undefined, dir)));
    renameSync(asset, 'src/controller.json');
} finally {
    rmSync(dir, { recursive: true, force: true });
}
