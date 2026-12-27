import js from '@eslint/js';
import globals from 'globals';
import html from 'eslint-plugin-html';

export default [
    { ignores: ['node_modules/**', 'site/**', 'portable.html', 'sdk/**'] },
    {
        files: ['src/**/*.js', 'index.html'],
        rules: js.configs.recommended.rules,
        languageOptions: { globals: globals.browser },
    },
    {
        files: ['index.html'],
        plugins: { html },
    },
    {
        files: ['src/dojang/worker.js'],
        languageOptions: { globals: globals.worker },
    },
    {
        files: ['*.mjs', 'tests/**/*.mjs', 'tools/**/*.mjs', 'training/**/*.mjs'],
        rules: js.configs.recommended.rules,
        languageOptions: { globals: globals.node },
    },
    {
        // Playwright page callbacks run in the browser.
        files: ['tests/**/*.mjs'],
        languageOptions: { globals: globals.browser },
    },
];
