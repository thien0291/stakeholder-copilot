#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests (and for trying the cue card without Claude).
// Emits the same kind of stream-json lines as `claude -p --output-format stream-json`.
// Modes (FAKE_CLAUDE_MODE): ok (default) · echo · auth-error · crash · slow
// It also recognizes the live read (--system-prompt) and prep/debrief (writes files like Claude would).
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

if (args.includes('--version')) {
  console.log('9.9.9 (fake Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: true, authMethod: 'fake' }));
  process.exit(0);
}

const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index === -1 ? null : args[index + 1];
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const today = new Date().toISOString().slice(0, 10);

function streamText(text) {
  emit({ type: 'stream_event', event: { type: 'message_start' } });
  for (const piece of text.match(/[\s\S]{1,24}/g) ?? []) {
    emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } });
  }
  emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
}

function finish(text, turns = 2) {
  emit({ type: 'result', subtype: 'success', is_error: false, result: text, duration_ms: 42, total_cost_usd: 0, num_turns: turns, session_id: 'fake-session' });
}

const ANSWER = [
  '**Say:** Yes: the forecast is $42k of the $50k budget (84%), licence included.',
  '**Why it lands:** Tom tracks variance against the approved budget.',
  '**If they push:** Only a two-week slip adds cost, about $2.5k.',
  '**Source:** facts.md',
].join('\n');

const INSIGHTS = JSON.stringify({
  people: [
    { name: 'Tom Okafor', focus: 'Budget variance and the pending licence', signal: 'skeptical', evidence: 'Are we still inside the fifty thousand?', open_question: '' },
    { name: 'Maya Chen', focus: 'Whether search ships with v2 in January', signal: 'supportive', evidence: 'will search still ship with v2', open_question: 'Will search still ship with v2 in January?' },
  ],
  coach: 'Answer Maya with the date first, then one line on customers.',
  summary: 'Budget is settled; the launch scope is the open question.',
});

async function runTask(input) {
  const target = /Write the brief to: (\S+)/.exec(input)?.[1];
  if (input.includes('# Build the project brief') && target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `# Project brief (fake)\n\n- Sessions seen: ${(input.match(/### Session of/g) || []).length}\n`);
    emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: target } }] } });
    streamText(`Wrote ${target}.`);
    finish(`Wrote ${target}.`, 2);
    return;
  }
  const kind = input.includes('# Debrief and coach') ? 'debrief' : 'prep';
  emit({ type: 'stream_event', event: { type: 'message_start' } });
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading the profiles.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'facts.md' } }] } });
  fs.mkdirSync('meetings', { recursive: true });
  const file = path.join('meetings', `${today}-fake-${kind}.md`);
  const body =
    kind === 'prep'
      ? `# Brief: fake meeting\n\n## My 3 messages\n1. On track.\n2. Inside budget.\n3. Rollback tested on 16 Dec.\n\n| Who | Question | Say |\n|---|---|---|\n| Tom | Budget? | **Yes: $42k of $50k.** |\n`
      : `# Debrief: fake meeting\n\n## Decisions\n- Keep the January date.\n\n## Coaching\n| Question (who) | Answered first? | Better version |\n|---|---|---|\n| Budget (Tom) | Yes | Yes: $42k of $50k. |\n`;
  fs.writeFileSync(file, body);
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: file } }] } });
  if (kind === 'debrief') {
    fs.appendFileSync('coaching-log.md', `| ${today} | Fake meeting | 1 | 1/1 | 9 | 1/1 | – | Keep answering first. |\n`);
    const profile = path.join('stakeholders', 'tom-okafor.md');
    if (fs.existsSync(profile)) fs.appendFileSync(profile, `- ${today}: Asked about the budget again (fake debrief).\n`);
  }
  streamText(kind === 'prep' ? `Brief saved to ${file}.` : `Debrief saved to ${file}. Profiles updated.`);
  finish(kind === 'prep' ? `Brief saved to ${file}.` : `Debrief saved to ${file}.`, 3);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});
process.stdin.on('end', async () => {
  const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
  emit({ type: 'system', subtype: 'init', model: valueAfter('--model') || 'fake', session_id: 'fake-session' });

  if (mode === 'echo') {
    const claudeMd = process.env.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD ?? '';
    emit({ type: 'result', subtype: 'success', is_error: false, result: `chars=${input.length};args=${args.join(' ')};claudemd=${claudeMd}` });
    return;
  }
  if (mode === 'auth-error') {
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Failed to authenticate.' }] }, error: 'authentication_failed' });
    emit({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate. Run `claude auth login` to sign in again.' });
    return;
  }
  if (mode === 'crash') {
    process.stderr.write('fake crash\n');
    process.exit(3);
  }
  if (mode === 'slow') await sleep(5000);

  if (args.includes('--system-prompt')) {
    streamText(INSIGHTS);
    finish(INSIGHTS, 1);
    return;
  }
  if (args.includes('--allowedTools')) {
    await runTask(input);
    return;
  }
  emit({ type: 'stream_event', event: { type: 'message_start' } });
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Checking the facts.' } } });
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Checking the facts.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'facts.md' } }] } });
  streamText(ANSWER);
  finish(ANSWER);
});
