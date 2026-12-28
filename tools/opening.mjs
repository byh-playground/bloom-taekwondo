import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
const script = await build({
    entryPoints: ['src/opening/main.js'],
    bundle: true,
    loader: { '.mp3': 'binary' },
    format: 'iife',
    minify: true,
    target: 'es2022',
    write: false,
});
await writeFile(
    process.argv[2] ?? 'opening-preview.html',
    `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>BLOOM 태권도 · 무성 오프닝</title>
<style>
*{margin:0;box-sizing:border-box}body{background:#080d17;height:100dvh;display:grid;place-items:center;overflow:hidden;touch-action:manipulation}
main{width:min(100vw,177.77778dvh);aspect-ratio:16/9;position:relative;overflow:hidden}
canvas{width:100%;height:100%;display:block}

</style></head><body><main><canvas aria-label="도장깨기 오프닝"></canvas></main><script>${script.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`,
);
