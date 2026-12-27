import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const base = process.env.BASE_SHA;
if (!base || !/^[0-9a-f]{40}$/.test(base)) throw new Error('BASE_SHA must be a commit SHA');
const files = execFileSync('git', ['diff', '--name-only', '-z', '--diff-filter=ACMR', base + '...HEAD'], {
    encoding: 'utf8',
})
    .split('\0')
    .filter((file) => file && existsSync(file));
const sources = files.filter((file) => !file.startsWith('sdk/') && file !== 'src/controller.json');
function check(tool, args) {
    if (!args.length) return;
    execFileSync(process.execPath, [tool, ...args], { stdio: 'inherit' });
}
const format = sources.filter((file) => /\.(js|mjs|cjs|html?|css|json|md)$/i.test(file));
const lint = sources.filter((file) => /\.(js|mjs|cjs|html?)$/i.test(file));
if (format.length) check('node_modules/prettier/bin/prettier.cjs', ['--check', ...format]);
if (lint.length) check('node_modules/eslint/bin/eslint.js', ['--no-warn-ignored', ...lint]);
console.log('Changed files: ' + files.length);
