import js from '@eslint/js';
import globals from 'globals';
import html from 'eslint-plugin-html';

export default [
    { ignores: ['node_modules/**', 'site/**', 'portable.html', 'sdk/**'] },
    {
        files: ['src/**/*.js', 'index.html', 'tools/review/stage.js', 'tools/review/gallery.html'],
        rules: js.configs.recommended.rules,
        languageOptions: { globals: globals.browser },
    },
    {
        files: ['index.html', 'tools/review/gallery.html'],
        plugins: { html },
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
