import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, help } from '../src/cli.js';

test('boolean flags do not swallow the next word', () => {
  assert.deepEqual(parseArgs(['init', '--demo', 'my-meetings']), { positional: ['init', 'my-meetings'], flags: { demo: true } });
});

test('value flags, short flags and the = form', () => {
  const { positional, flags } = parseArgs(['ask', 'budget?', '--who', 'tom', '-m', 'sonnet', '--port=0', '-w', 'ws']);
  assert.deepEqual(positional, ['ask', 'budget?']);
  assert.deepEqual(flags, { who: 'tom', model: 'sonnet', port: '0', workspace: 'ws' });
});

test('unknown options and missing values are errors', () => {
  assert.throws(() => parseArgs(['--wat']), /Unknown option --wat/);
  assert.throws(() => parseArgs(['-x']), /Unknown option -x/);
  assert.throws(() => parseArgs(['serve', '--port']), /needs a value/);
});

test('-- ends the options', () => {
  assert.deepEqual(parseArgs(['ask', '--', '--not-a-flag']).positional, ['ask', '--not-a-flag']);
});

test('help lists every command', () => {
  for (const command of ['init', 'serve', 'ask', 'prep', 'debrief', 'doctor']) assert.match(help(), new RegExp(`stakeholder-copilot ${command}`));
});
