import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LiveMeeting, looksLikeQuestion, slugify } from '../src/live.js';

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'skc-live-'));
const resolveSpeaker = (name) => (name === 'You' ? { name: 'Me', me: true } : { name, me: false });
const meta = (key = 'meet:/abc') => ({ platform: 'meet', title: 'Atlas check-in', meetingKey: key, inMeeting: true, captionsOn: true });

test('slugify handles Vietnamese and empty titles', () => {
  assert.equal(slugify('Họp với Đức về ngân sách'), 'hop-voi-duc-ve-ngan-sach');
  assert.equal(slugify('  '), 'meeting');
});

test('looksLikeQuestion: punctuation, or Vietnamese question words', () => {
  assert.ok(looksLikeQuestion('Are we still inside the budget?'));
  assert.ok(looksLikeQuestion('Khi nào thì xong được không'));
  assert.ok(!looksLikeQuestion('Thanks everyone.'));
  assert.ok(!looksLikeQuestion('Ok?'));
});

test('ingest: partials, each final once, your own lines mapped to you, saved to live.txt', async () => {
  const workspace = await tempDir();
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  const updates = [];
  live.on('transcript', (data) => updates.push(data));

  await live.ingest({ ...meta(), events: [{ id: 'a.0', speaker: 'Tom', text: 'Are we', final: false }] });
  assert.equal(live.partials.size, 1);
  await live.ingest({
    ...meta(),
    events: [
      { id: 'a.0', speaker: 'Tom', text: 'Are we inside the budget?', final: true },
      { id: 'a.0', speaker: 'Tom', text: 'duplicate', final: true },
      { id: 'b.0', speaker: 'You', text: '  Yes,   $42k  of $50k. ', final: true },
    ],
  });

  assert.deepEqual(live.lines.map((line) => [line.speaker, line.text, line.me]), [
    ['Tom', 'Are we inside the budget?', false],
    ['Me', 'Yes, $42k of $50k.', true],
  ]);
  assert.equal(live.partials.size, 0);
  assert.equal(updates.length, 2);
  const saved = await fs.readFile(path.join(workspace, 'transcripts', 'live.txt'), 'utf8');
  assert.match(saved, /^\[\d\d:\d\d:\d\d\] Tom: Are we inside the budget\?\n\[\d\d:\d\d:\d\d\] Me: Yes, \$42k of \$50k\.\n$/);
  const status = live.status();
  assert.equal(status.meeting.title, 'Atlas check-in');
  assert.equal(status.extension.connected, true);
  assert.equal(status.extension.captionsOn, true);
});

test('a different meeting archives the previous transcript and starts fresh', async () => {
  const workspace = await tempDir();
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  const meetings = [];
  live.on('meeting', (data) => meetings.push(data));
  await live.ingest({ ...meta('meet:/one'), events: [{ id: 'x.0', speaker: 'Tom', text: 'First meeting.', final: true }] });
  const result = await live.ingest({ ...meta('meet:/two'), title: 'Second', events: [{ id: 'y.0', speaker: 'Maya', text: 'Hi', final: false }] });
  assert.match(result.archived, /^transcripts\/\d{4}-\d\d-\d\d-\d{4}-atlas-check-in\.txt$/);
  assert.equal(live.lines.length, 0);
  assert.equal(live.partials.size, 1);
  assert.equal(live.meeting.key, 'meet:/two');
  assert.equal(live.meeting.title, 'Second');
  const archived = await fs.readFile(path.join(workspace, result.archived), 'utf8');
  assert.match(archived, /Tom: First meeting\./);
  await assert.rejects(fs.access(path.join(workspace, 'transcripts', 'live.txt')));
  assert.equal(meetings.at(-1).archived, result.archived);
});

test('load() picks up live.txt after a restart; newMeeting() archives and resets', async () => {
  const workspace = await tempDir();
  await fs.mkdir(path.join(workspace, 'transcripts'));
  await fs.writeFile(path.join(workspace, 'transcripts', 'live.txt'), '[10:00:00] Maya Chen: Hello.\n[10:00:05] You: Hi.\n');
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  await live.load();
  assert.deepEqual(live.lines.map((line) => [line.time, line.speaker, line.me]), [
    ['10:00:00', 'Maya Chen', false],
    ['10:00:05', 'Me', true],
  ]);
  const archived = await live.newMeeting({ title: 'Weekly' });
  assert.ok(archived.startsWith('transcripts/'));
  assert.equal(live.lines.length, 0);
  assert.equal(live.meeting.title, 'Weekly');
  assert.equal(await live.newMeeting(), null, 'nothing to archive the second time');
});

test('after a restart, the same meeting continues; leftovers from an unknown meeting are archived', async () => {
  const workspace = await tempDir();
  const first = new LiveMeeting({ workspace, resolveSpeaker });
  await first.ingest({ ...meta('meet:/same'), events: [{ id: 'a.0', speaker: 'Tom', text: 'Before the restart.', final: true }] });

  const restarted = new LiveMeeting({ workspace, resolveSpeaker });
  await restarted.load();
  assert.equal(restarted.meeting.key, 'meet:/same');
  const same = await restarted.ingest({ ...meta('meet:/same'), events: [{ id: 'b.0', speaker: 'Tom', text: 'After the restart.', final: true }] });
  assert.equal(same.archived, null);
  assert.equal(restarted.lines.length, 2);

  await fs.rm(path.join(workspace, 'transcripts', 'live.meta.json'));
  const unknown = new LiveMeeting({ workspace, resolveSpeaker });
  await unknown.load();
  assert.equal(unknown.meeting.key, 'earlier');
  const next = await unknown.ingest({ ...meta('meet:/new'), events: [{ id: 'n.0', speaker: 'Tom', text: 'New', final: false }] });
  assert.ok(next.archived);
  assert.equal(unknown.lines.length, 0);
});

test('a heartbeat from another open tab does not switch the meeting', async () => {
  const workspace = await tempDir();
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  await live.ingest({ ...meta('meet:/real'), events: [{ id: 'a.0', speaker: 'Tom', text: 'Real meeting.', final: true }] });
  const beat = await live.ingest({ ...meta('teams:stale tab'), events: [] });
  assert.equal(beat.archived, null);
  assert.equal(live.meeting.key, 'meet:/real');
  assert.equal(live.lines.length, 1);
});

test('your notes are kept with the meeting and archived next to its transcript', async () => {
  const workspace = await tempDir();
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  await live.ingest({ ...meta('meet:/n'), events: [{ id: 'a.0', speaker: 'Tom', text: 'Why slower?', final: true }] });
  assert.equal(await live.addNote('   '), null);
  await live.addNote('The cause is the  retrieval step, not the model');
  const restarted = new LiveMeeting({ workspace, resolveSpeaker });
  await restarted.load();
  assert.deepEqual(restarted.notes.map((n) => n.text), ['The cause is the retrieval step, not the model']);
  const archived = await restarted.newMeeting();
  const notesFile = path.join(workspace, archived.replace(/\.txt$/, '-notes.md'));
  assert.match(await fs.readFile(notesFile, 'utf8'), /retrieval step/);
  assert.deepEqual(restarted.notes, []);
});

test('addLines() stores pasted lines with their speakers', async () => {
  const workspace = await tempDir();
  const live = new LiveMeeting({ workspace, resolveSpeaker });
  assert.equal(await live.addLines([{ speaker: 'Priya', text: 'Rollback?' }, { speaker: 'Tom', text: '   ' }, { time: '09:30', speaker: 'You', text: 'Tested Monday.' }]), 2);
  assert.deepEqual(live.recentText(), [`[${live.lines[0].time}] Priya: Rollback?`, '[09:30] Me: Tested Monday.']);
});

test('talk share: my words, my current stretch and my longest one', async () => {
  const live = new LiveMeeting({ workspace: await tempDir(), resolveSpeaker });
  const call = meta('meet:/talk');
  await live.ingest({ ...call, events: [{ id: 't.0', speaker: 'Tom', text: 'How is it going?', final: true }] });
  await live.ingest({ ...call, events: [{ id: 't.1', speaker: 'You', text: 'one two three four five', final: true }] });
  await live.ingest({ ...call, events: [{ id: 't.2', speaker: 'You', text: 'six seven eight', final: true }] });
  assert.equal(live.currentRun(), 8);
  await live.ingest({ ...call, events: [{ id: 't.3', speaker: 'You', text: 'and nine ten', final: false }] });
  assert.equal(live.currentRun(), 11, 'what I am saying right now counts too');
  await live.ingest({ ...call, events: [{ id: 't.4', speaker: 'Tom', text: 'Got it, thanks a lot', final: true }] });
  const talk = live.talkSummary();
  assert.equal(talk.myWords, 8);
  assert.equal(talk.otherWords, 9);
  assert.equal(talk.longestRun, 8);
  assert.equal(talk.myRun, 0);
  assert.equal(talk.myShare, 47);
});

test('looksLikeQuestion: English questions heard in the room, without a question mark', () => {
  assert.ok(looksLikeQuestion('how are we doing on the budget'));
  assert.ok(looksLikeQuestion('can you send me the plan today'));
  assert.ok(!looksLikeQuestion('Will do.'));
  assert.ok(!looksLikeQuestion('the plan is ready for review'));
});

test('lines heard in the room: their own source, and the extension status stays as it was', async () => {
  const live = new LiveMeeting({ workspace: await tempDir(), resolveSpeaker });
  await live.ingest({ ...meta('meet:/call'), events: [] }); // a heartbeat from the extension
  const heard = { id: 'room-1-0-0', speaker: 'Someone in the room', text: 'how are we doing on the budget', final: true };
  await live.ingest({ platform: 'room', title: 'In-person meeting', meetingKey: 'room:1', inMeeting: true, captionsOn: true, events: [heard] });
  const status = live.status();
  assert.equal(status.extension.platform, 'meet');
  assert.equal(status.room.listening, true);
  assert.equal(status.meeting.platform, 'room');
  assert.equal(status.meeting.key, 'room:1');
  assert.equal(live.lines.at(-1).speaker, 'Someone in the room');
  assert.equal(live.status(Date.now() + 20_000).room.listening, false, 'not heard for a while: not listening');
});
