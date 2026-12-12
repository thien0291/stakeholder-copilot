#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests (and for trying the cue card without Claude).
// Emits the same kind of stream-json lines as `claude -p --output-format stream-json`.
// Modes (FAKE_CLAUDE_MODE): ok (default) · echo · auth-error · crash · slow
// It also recognizes the quick answer pass and the live read (--system-prompt), and prep/debrief
// (writes files like Claude would). A question about the "2027 roadmap" isn't in the notes, so the quick
// pass says "not in my notes" and the project search (the deep pass) answers it.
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
  '**They want to know:** Whether the project stays inside the approved budget.',
  '**Say:** Yes: the forecast is $42k of the $50k budget (84%), licence included.',
  '**How to say it:** Lead with the number: Tom tracks variance against the approved budget.',
  '**If they push:** Only a two-week slip adds cost, about $2.5k.',
  '**Source:** facts.md',
].join('\n');

const NOT_FOUND = [
  '**They want to know:** What the 2027 roadmap commits to.',
  "**Say:** I don't have the 2027 roadmap in my notes. I'll confirm it after this call.",
  '**How to say it:** Say it plainly and give a time for the follow-up.',
  '**If they push:** Offer to send the roadmap today.',
  '**Source:** not in my notes',
].join('\n');

const FROM_PROJECT = [
  '**They want to know:** What the 2027 roadmap commits to.',
  '**Say:** The 2027 roadmap has two releases: search in March and offline mode in September.',
  '**How to say it:** Give the two dates first, then offer the document.',
  '**If they push:** Offline mode depends on the new sync service.',
  '**Source:** docs/roadmap.md',
].join('\n');

/** The question as the card should show it when it came from captions. */
function heardLine(input) {
  const heard = /Question, as heard in the meeting: "([^"]*)"/.exec(input)?.[1];
  return heard ? `**Heard as:** ${heard.trim()}\n` : '';
}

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
  const file = path.join('meetings', `${today}-fake-${kind === 'prep' ? 'brief' : 'debrief'}.md`);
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
    const thinking = process.env.MAX_THINKING_TOKENS ?? '';
    emit({ type: 'result', subtype: 'success', is_error: false, result: `chars=${input.length};args=${args.join(' ')};thinking=${thinking};claudemd=${claudeMd}` });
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

  const quick = (valueAfter('--system-prompt') ?? '').includes('answer cards');
  if (quick) {
    const text = heardLine(input) + (/2027 roadmap/i.test(input) ? NOT_FOUND : ANSWER);
    streamText(text);
    finish(text, 1);
    return;
  }
  if (args.includes('--system-prompt')) {
    streamText(INSIGHTS);
    finish(INSIGHTS, 1);
    return;
  }
  if (args.includes('--allowedTools')) {
    await runTask(input);
    return;
  }
  // The deep pass: searches files first.
  const roadmap = /2027 roadmap/i.test(input);
  emit({ type: 'stream_event', event: { type: 'message_start' } });
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Checking the facts.' } } });
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Checking the facts.' }, roadmap ? { type: 'tool_use', name: 'Grep', input: { pattern: 'roadmap' } } : { type: 'tool_use', name: 'Read', input: { file_path: 'facts.md' } }] } });
  const text = heardLine(input) + (roadmap ? FROM_PROJECT : ANSWER);
  streamText(text);
  finish(text);
});
