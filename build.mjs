import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
const bundle = async (file, define = {}) => {
    const r = await build({
        entryPoints: ['src/dojang/' + file],
        metafile: true,
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2022',
        write: false,
        define,
    });
    if (Object.keys(r.metafile.inputs).some((k) => k.includes('motion-training') || k.startsWith('training/')))
        throw Error('training leaked into runtime');
    return r.outputFiles[0].text;
};
const worker = await bundle('worker.js');
const main = await bundle('dojo.js', { 'globalThis.__motionLabSource': JSON.stringify(worker) });
const html = await readFile('src/dojang/index.html', 'utf8');
await writeFile(
    'index.html',
    html.replace(
        /<script type="module".*?<\/script>/s,
        () => '<script>' + main.replace(/<\/script/gi, '<\\/script') + '</script>',
    ),
);
