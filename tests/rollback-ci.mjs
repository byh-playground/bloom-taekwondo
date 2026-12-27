import { probe } from './rollback-fixture.js';
import { build } from 'esbuild';
import { chromium, firefox } from 'playwright';
import { unlink } from 'node:fs/promises';
const print = (r) => {
    const x = { ...r };
    delete x.summary;
    delete x.heads;
    return x;
};
function diffs(a, b, path = '', out = []) {
    if (out.length >= 8) return out;
    if (typeof a === 'object' && a && typeof b === 'object' && b) {
        for (const k of Object.keys(a)) diffs(a[k], b[k], path + '.' + k, out);
    } else if (!Object.is(a, b)) out.push([path, a, b]);
    return out;
}
const baseline = await probe(600, true);
console.log('Node independent native worlds', print(baseline));
const inject = ['tools/physical-libm.js'];
await build({
    entryPoints: ['tests/rollback-fixture.js'],
    target: 'es2022',
    platform: 'node',
    format: 'esm',
    bundle: true,
    inject,
    outfile: 'tests/.fixed-probe.mjs',
});
const { probe: fixedProbe } = await import('./.fixed-probe.mjs');
const fixed = await fixedProbe(600, true);
console.log(
    'fixed native physical behavior',
    print(fixed),
    'baseline KO frame',
    baseline.frames,
    'fixed KO frame',
    fixed.frames,
);
for (const [name, engine] of [
    ['chromium', chromium],
    ['firefox', firefox],
]) {
    const b = await engine.launch();
    try {
        for (const lock of [false, true]) {
            const canonical = lock ? fixed : baseline;
            const bundle = await build({
                entryPoints: ['tests/rollback-fixture.js'],
                bundle: true,
                platform: 'browser',
                format: 'iife',
                globalName: 'Probe',
                inject: lock ? inject : [],
                write: false,
            });
            const p = await b.newPage();
            await p.addScriptTag({ content: bundle.outputFiles[0].text });
            const result = await p.evaluate(async () => await globalThis.Probe.probe(600, false));
            await p.close();
            const bad = result.summary.findIndex((h, i) => h[0] !== canonical.summary[i]?.[0]),
                phys = result.summary.findIndex((h, i) => h[2] !== canonical.summary[i]?.[2]);
            console.log(
                name,
                lock ? 'scoped GameKit libm' : 'native',
                'first authority mismatch',
                bad,
                'first physics mismatch',
                phys,
                'KO frame',
                result.frames,
                'sample',
                bad >= 0 && bad < 12 ? diffs(canonical.heads[bad], result.heads[bad]) : [],
            );
            if (lock && (bad !== -1 || result.frames !== canonical.frames)) process.exitCode = 1;
        }
    } finally {
        await b.close();
    }
}
await unlink('tests/.fixed-probe.mjs');
