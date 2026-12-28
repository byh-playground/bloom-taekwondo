import { build } from 'esbuild';
import { unlink } from 'node:fs/promises';
const file = 'tests/.canonical-dojang.mjs';
try {
    await build({
        entryPoints: ['tests/dojang.mjs'],
        target: 'es2022',
        platform: 'node',
        format: 'esm',
        bundle: true,
        inject: ['tools/physical-libm.js'],
        outfile: file,
    });
    // Same actual practice/AI, motion, contact and KO scenarios as npm test,
    // now compiled with the runtime's authoritative math rather than native libm.
    await import('./.canonical-dojang.mjs');
} finally {
    await unlink(file).catch(() => {});
}
