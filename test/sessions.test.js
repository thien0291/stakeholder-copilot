import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractSessionNotes } from '../src/sessions.js';
import { encodeProjectDir } from '../src/projects.js';
import { buildAskInput } from '../src/prompts.js';
import { parseFrontMatter } from '../src/stakeholders.js';

test('session excerpts: your prompts and Claude replies, newest session first, no tool output', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-sessions-'));
  const project = '/work/sales agent';
  const dir = path.join(home, '.claude', 'projects', encodeProjectDir(project));
  await fs.mkdir(dir, { recursive: true });
  const line = (o) => JSON.stringify(o);
  await fs.writeFile(
    path.join(dir, 'old.jsonl'),
    [line({ type: 'user', message: { content: 'Old question about Hải Phòng' } })].join('\n'),
  );
  await fs.utimes(path.join(dir, 'old.jsonl'), new Date(2026, 0, 1), new Date(2026, 0, 1));
  await fs.writeFile(
    path.join(dir, 'new.jsonl'),
    [
      line({ type: 'custom-title', customTitle: 'Pilot pricing' }),
      line({ type: 'user', message: { content: 'What is the POC price?' } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'The POC is 120M VND.' }, { type: 'tool_use', name: 'Read' }] } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'huge file dump' }] } }),
      line({ type: 'user', isMeta: true, message: { content: 'meta noise' } }),
      line({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }),
      'not json',
    ].join('\n'),
  );
  const notes = await extractSessionNotes(project, { home });
  assert.equal(notes.sessions, 2);
  assert.ok(notes.text.indexOf('Pilot pricing') < notes.text.indexOf('Old question'), 'newest first');
  assert.match(notes.text, /ME: What is the POC price\?\n\nCLAUDE: The POC is 120M VND\./);
  assert.ok(!notes.text.includes('huge file dump'));
  assert.ok(!notes.text.includes('meta noise'));
  assert.ok(!notes.text.includes('/clear'));
  assert.deepEqual(await extractSessionNotes('/no/such/project', { home }), { sessions: 0, text: '' });
});

test('live answers get the project brief and may search the project', () => {
  const input = buildAskInput({ skill: '# Answer card', brief: 'The plant is in Hải Phòng.', project: { name: 'agent', path: '/p' }, question: 'where?', today: '2026-12-12' });
  assert.match(input, /## Project brief[^\n]*\nThe plant is in Hải Phòng\./);
  assert.match(input, /search the project with Grep/);
});

test('your angle and notes reach the answer prompt as your own view', () => {
  const input = buildAskInput({ skill: 's', question: 'why slower?', hint: 'blame retrieval, not the model', meetingNotes: ['[10:01] Tom wants a date'], myNotes: '- I prefer weekly status', today: '2026-12-12' });
  assert.match(input, /My angle for this answer \(follow it\): blame retrieval/);
  assert.match(input, /treat facts I state there as true/);
  assert.match(input, /## My notes for this meeting[^\n]*\n- \[10:01\] Tom wants a date/);
  assert.match(input, /## My standing notes[^\n]*\n- I prefer weekly status/);
});

test('questions from captions are corrected first and shown as "Heard as"', () => {
  const heard = buildAskInput({ skill: 's', question: 'có gì cần edules giúp không', heard: true, today: '2026-12-12' });
  assert.match(heard, /mishear words/);
  assert.match(heard, /\*\*Heard as:\*\*/);
  const typed = buildAskInput({ skill: 's', question: 'budget?', today: '2026-12-12' });
  assert.ok(!typed.includes('mishear'), 'a typed question needs no correction');
});

test('"#" right after the colon is a comment, not a value', () => {
  assert.deepEqual(parseFrontMatter('---\ndetail_level:     # headline | summary\n---\n').data.detail_level, []);
});
