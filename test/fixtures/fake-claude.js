#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests (and for trying the cue card without Claude).
// Emits the same kind of stream-json lines as `claude -p --output-format stream-json`.
// Modes (FAKE_CLAUDE_MODE): ok (default) · echo · auth-error · crash · slow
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

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});
process.stdin.on('end', () => {
  const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
  emit({ type: 'system', subtype: 'init', model: valueAfter('--model') || 'fake', session_id: 'fake-session' });

  if (mode === 'echo') {
    emit({ type: 'result', subtype: 'success', is_error: false, result: `chars=${input.length};args=${args.join(' ')}` });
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

  const answer = [
    '**Say:** Yes: the forecast is $42k of the $50k budget (84%), licence included.',
    '**Why it lands:** Tom tracks variance against the approved budget.',
    '**If they push:** Only a two-week slip adds cost, about $2.5k.',
    '**Source:** facts.md',
  ].join('\n');

  const run = () => {
    emit({ type: 'stream_event', event: { type: 'message_start' } });
    emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Checking the facts.' } } });
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: 'Checking the facts.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'facts.md' } }] } });
    emit({ type: 'stream_event', event: { type: 'message_start' } });
    for (const piece of answer.match(/[\s\S]{1,24}/g)) {
      emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } });
    }
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
    emit({ type: 'result', subtype: 'success', is_error: false, result: answer, duration_ms: 42, total_cost_usd: 0, num_turns: 2, session_id: 'fake-session' });
  };

  if (mode === 'slow') setTimeout(run, 5000);
  else run();
});
