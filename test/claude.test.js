import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createStreamParser, runClaude, askArgs, quickArgs, QUICK_SYSTEM_PROMPT, taskArgs, insightsArgs, resolveClaudeCommand, checkClaude, checkAuth } from '../src/claude.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.js', import.meta.url));
const useFake = () => {
  process.env.STAKEHOLDER_COPILOT_CLAUDE = JSON.stringify([process.execPath, FAKE]);
};

test('parser turns stream-json into simple events, across awkward chunks', () => {
  const events = [];
  const parser = createStreamParser((event) => events.push(event));
  const lines = [
    { type: 'system', subtype: 'init', model: 'haiku', session_id: 's1' },
    { type: 'stream_event', event: { type: 'message_start' } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }, { type: 'tool_use', name: 'Read', input: { file_path: '/w/facts.md' } }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Hello', duration_ms: 5, total_cost_usd: 0.001, num_turns: 1 },
  ]
    .map((line) => JSON.stringify(line))
    .join('\n');
  for (let i = 0; i < lines.length; i += 7) parser.push(lines.slice(i, i + 7));
  parser.push('\nthis line is not json\n');
  parser.end();
  assert.deepEqual(events.map((event) => event.type), ['init', 'turn', 'text', 'text', 'tool', 'result']);
  assert.equal(events.filter((event) => event.type === 'text').map((event) => event.text).join(''), 'Hello');
  assert.deepEqual(events[4], { type: 'tool', name: 'Read', detail: '/w/facts.md' });
  assert.equal(events[5].ok, true);
  assert.equal(events[5].costUsd, 0.001);
});

test('an error result is not ok, even when its subtype says "success"', () => {
  const events = [];
  const parser = createStreamParser((event) => events.push(event));
  parser.push(`${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Failed to authenticate' }] }, error: 'authentication_failed' })}\n`);
  parser.push(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. Run claude auth login' })}\n`);
  assert.deepEqual(events.map((event) => event.type), ['result']);
  assert.equal(events[0].ok, false);
});

test('live answers are read-only; prep and debrief may edit only the workspace', () => {
  const ask = askArgs('haiku', { project: '/code/app' });
  assert.ok(ask.includes('-p'));
  assert.ok(ask.includes('--strict-mcp-config'));
  assert.ok(ask.includes('--no-session-persistence'));
  assert.equal(ask[ask.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.equal(ask[ask.indexOf('--model') + 1], 'haiku');
  assert.equal(ask[ask.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.ok(!ask.includes('--allowedTools'), 'reads outside the workspace and project are refused, not allowed');
  assert.deepEqual(ask.slice(-2), ['--add-dir', '/code/app']);
  assert.ok(!askArgs('haiku').includes('--add-dir'));

  const task = taskArgs('opus', { workspace: '/ws', project: '/code/app' });
  assert.equal(task[task.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(task[task.indexOf('--tools') + 1], 'Read,Grep,Glob,Edit,Write');
  const allowed = task.indexOf('--allowedTools');
  assert.deepEqual(task.slice(allowed + 1, allowed + 3), ['Edit(//ws/**)', 'Write(//ws/**)']);
  assert.deepEqual(task.slice(-2), ['--add-dir', '/code/app']);
  assert.ok(!task.join(' ').includes('Bash'));

  const read = insightsArgs('haiku', 'SYSTEM');
  assert.equal(read[read.indexOf('--tools') + 1], '');
  assert.equal(read[read.indexOf('--system-prompt') + 1], 'SYSTEM');
  assert.equal(read[read.indexOf('--max-turns') + 1], '1');
});

test('error results carry their messages in "errors"', () => {
  const events = [];
  const parser = createStreamParser((event) => events.push(event));
  parser.push(`${JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['Reached max turns (6)'] })}\n`);
  assert.equal(events[0].ok, false);
  assert.equal(events[0].text, 'Reached max turns (6)');
});

test('the claude command can be overridden', () => {
  assert.deepEqual(resolveClaudeCommand({}), { command: 'claude', prefix: [] });
  assert.deepEqual(resolveClaudeCommand({ STAKEHOLDER_COPILOT_CLAUDE: '/opt/claude' }), { command: '/opt/claude', prefix: [] });
  assert.deepEqual(resolveClaudeCommand({ STAKEHOLDER_COPILOT_CLAUDE: '["node","fake.js"]' }), { command: 'node', prefix: ['fake.js'] });
  assert.throws(() => resolveClaudeCommand({ STAKEHOLDER_COPILOT_CLAUDE: '[1]' }), /JSON array of strings/);
});

describe('running a fake claude', () => {
  before(useFake);
  after(() => {
    delete process.env.STAKEHOLDER_COPILOT_CLAUDE;
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('streams events and returns the final answer', async () => {
    const events = [];
    const { result, aborted } = await runClaude({ cwd: process.cwd(), args: askArgs('haiku'), input: 'question', onEvent: (event) => events.push(event) });
    assert.equal(aborted, false);
    assert.equal(result.ok, true);
    assert.match(result.text, /^\*\*Say:\*\* Yes/m);
    assert.ok(events.some((event) => event.type === 'tool' && event.name === 'Read'));
    assert.equal(events.filter((event) => event.type === 'turn').length, 2);
  });

  test('the prompt reaches the CLI through stdin, and args are passed as-is', async () => {
    process.env.FAKE_CLAUDE_MODE = 'echo';
    const { result } = await runClaude({ cwd: process.cwd(), args: ['-p', '--model', 'opus'], input: 'héllo; $(rm -rf /)' });
    assert.equal(result.text, 'chars=18;args=-p --model opus;thinking=;claudemd=');
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('an auth problem comes back as a result that is not ok', async () => {
    process.env.FAKE_CLAUDE_MODE = 'auth-error';
    const { result } = await runClaude({ cwd: process.cwd(), args: [], input: '' });
    assert.equal(result.ok, false);
    assert.match(result.text, /claude auth login/);
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('a crash without a result rejects with the error output', async () => {
    process.env.FAKE_CLAUDE_MODE = 'crash';
    await assert.rejects(runClaude({ cwd: process.cwd(), args: [], input: '' }), /fake crash/);
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('Stop (abort) ends a slow run quickly', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const controller = new AbortController();
    const started = Date.now();
    const running = runClaude({ cwd: process.cwd(), args: [], input: '', signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    const outcome = await running;
    assert.equal(outcome.aborted, true);
    assert.ok(Date.now() - started < 3000);
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('a missing CLI gives an install hint', async () => {
    process.env.STAKEHOLDER_COPILOT_CLAUDE = '/nonexistent/claude-for-tests';
    await assert.rejects(runClaude({ cwd: process.cwd(), args: [], input: '' }), /Claude Code CLI not found/);
    assert.equal((await checkClaude()).ok, false);
    useFake();
  });

  test('version and login checks', async () => {
    assert.deepEqual(await checkClaude(), { ok: true, version: '9.9.9 (fake Claude Code)' });
    assert.deepEqual(await checkAuth(), { ok: true, detail: 'signed in (fake)' });
  });
});

test('quick answers: no tools, one turn, the short system prompt, and an optional effort', () => {
  const quick = quickArgs('haiku', { effort: 'low' });
  assert.equal(quick[quick.indexOf('--tools') + 1], '');
  assert.equal(quick[quick.indexOf('--system-prompt') + 1], QUICK_SYSTEM_PROMPT);
  assert.equal(quick[quick.indexOf('--max-turns') + 1], '1');
  assert.deepEqual(quick.slice(-2), ['--effort', 'low']);
  assert.ok(!quickArgs('claude-haiku-4-5').includes('--effort'));
  assert.ok(!quick.includes('--add-dir'), 'the quick pass reads no project files');
  const deep = askArgs('haiku', { project: '/code/app', effort: 'low' });
  assert.equal(deep[deep.indexOf('--effort') + 1], 'low');
  assert.deepEqual(deep.slice(-2), ['--add-dir', '/code/app']);
});
