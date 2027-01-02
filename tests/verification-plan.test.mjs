import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { VerificationPlan as Plan } from './verification-plan.mjs';

const names = (...files) => Plan.browser('changed', files).map((s) => s.file);
const basic = ['smoke.browser.mjs'];
assert.deepEqual(
    Plan.browser('smoke').map((s) => s.file),
    basic,
);
assert.deepEqual(names('sdk/particles.js', 'src/dojang/impact-particles.js'), [...basic, 'feedback.browser.mjs']);
assert.deepEqual(names('README.md', 'package.json'), basic);
assert.deepEqual(names('src/dojang/sound.js', 'assets/flower-step.mp3'), [...basic, 'feedback.browser.mjs']);
assert.deepEqual(names('src/dojang/boards.js', 'src/dojang/tour.js'), [
    ...basic,
    'expansion.browser.mjs',
    'tour.browser.mjs',
]);
assert.deepEqual(names('src/dojang/online-room.js'), [
    ...basic,
    'online-rematch.browser.mjs',
    'online-invite.browser.mjs',
]);
assert.deepEqual(names('src/dojang/dojang-input.js'), [...basic, 'controls.browser.mjs']);
assert.deepEqual(names('src/dojang/software.js'), [...basic, 'canvas.mjs']);
assert.deepEqual(Plan.browser('changed', ['src/dojang/replay-history.js']).at(-1), {
    file: 'online-rematch.browser.mjs',
    args: ['--quick'],
});
assert.throws(() => Plan.browser('typo'));
const full = Plan.browser('full');
assert.equal(full.length, 17);
assert.deepEqual(names('src/judo/session/rollback.js'), [
    ...basic,
    'judo-online.browser.mjs',
    'showcase-effects.browser.mjs',
]);
for (const { file, args } of full) {
    assert.ok(existsSync('tests/' + file), file);
    assert.ok(names('tests/' + file).includes(file));
    assert.deepEqual(args, []);
}
assert.equal(Plan.retrain(['src/dojang/simulation.js']), true);
assert.equal(Plan.retrain(['training/train.mjs']), true);
assert.equal(Plan.retrain(['src/dojang/dojo.js', 'docs/gameplay.md']), false);
const inputs = (version, train) => Plan.trainingInputs(JSON.stringify({ version, scripts: { train } }), 'package.json');
assert.deepEqual(inputs('1', 'a'), inputs('2', 'a'));
assert.notDeepEqual(inputs('1', 'a'), inputs('1', 'b'));
const lock = (version, dep) =>
    Plan.trainingInputs(
        JSON.stringify({ version, packages: { '': { version }, dep: { version: dep } } }),
        'package-lock.json',
    );
assert.deepEqual(lock('1', 'a'), lock('2', 'a'));
assert.notDeepEqual(lock('1', 'a'), lock('1', 'b'));
console.log('Browser scope, full inventory and training triggers passed.');
