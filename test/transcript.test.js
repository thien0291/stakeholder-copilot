import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseLine, readTail, formatLines, appendTranscript } from '../src/transcript.js';

test('parseLine: time, speaker and text are optional', () => {
  assert.deepEqual(parseLine('[10:03:05] Tom Okafor: Are we inside the budget?'), { time: '10:03:05', speaker: 'Tom Okafor', text: 'Are we inside the budget?' });
  assert.deepEqual(parseLine('Me: Yes.'), { time: null, speaker: 'Me', text: 'Yes.' });
  assert.deepEqual(parseLine('[9:05] just text'), { time: '9:05', speaker: null, text: 'just text' });
  assert.deepEqual(parseLine('See https://example.com/x'), { time: null, speaker: null, text: 'See https://example.com/x' });
  assert.equal(parseLine('Tom: costs: high').text, 'costs: high');
});

test('readTail: a missing file is not an error', async () => {
  assert.deepEqual(await readTail(path.join(os.tmpdir(), 'no-such-transcript.txt')), { exists: false, lines: [], total: 0 });
});

test('formatLines stamps lines that have no timestamp', () => {
  const now = new Date(2026, 11, 12, 10, 0, 0);
  assert.deepEqual(formatLines('hello\n\n[09:59:00] Tom: hi', { speaker: 'Tom', now }), ['[10:00:00] Tom: hello', '[09:59:00] Tom: hi']);
  assert.deepEqual(formatLines('no speaker', { now }), ['[10:00:00] no speaker']);
});

test('appendTranscript creates the file, fixes a missing newline, and readTail returns the last lines', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-transcript-'));
  const file = path.join(dir, 'transcripts', 'live.txt');
  assert.equal(await appendTranscript(file, 'first', { speaker: 'Maya' }), 1);
  await fs.appendFile(file, 'no newline at end');
  assert.equal(await appendTranscript(file, 'second\nthird', { speaker: 'Tom' }), 2);
  const text = await fs.readFile(file, 'utf8');
  assert.match(text, /no newline at end\n\[\d\d:\d\d:\d\d\] Tom: second\n/);
  const tail = await readTail(file, 2);
  assert.equal(tail.exists, true);
  assert.equal(tail.total, 4);
  assert.equal(tail.lines.length, 2);
  assert.match(tail.lines[1], /Tom: third$/);
  assert.equal(await appendTranscript(file, '   \n  '), 0);
});
