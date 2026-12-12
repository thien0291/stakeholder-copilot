import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWorkspace } from '../src/workspace.js';
import { startServer } from '../src/server.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.js', import.meta.url));
const today = new Date().toISOString().slice(0, 10);

/** Read the server-sent events stream until `until(events)` is true (or time runs out). */
async function watchEvents(server, until, { timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  const ready = fetch(new URL(`/api/events?token=${server.token}`, server.url), { signal: controller.signal });
  const done = (async () => {
    const res = await ready;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (!event) continue;
          events.push({ event, data: data ? JSON.parse(data) : null });
          if (until(events)) return events;
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') throw err;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    return events;
  })();
  await ready;
  return done;
}

async function readStream(res) {
  const body = await res.text();
  return [...body.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(([, event, data]) => ({ event, data: JSON.parse(data) }));
}

describe('cue card server', () => {
  let server;
  let workspace;
  let project;
  const authed = (extra = {}) => ({ 'X-Copilot-Token': server.token, ...extra });
  const post = (route, body, headers = {}) =>
    fetch(new URL(route, server.url), { method: 'POST', headers: authed({ 'Content-Type': 'application/json', ...headers }), body: JSON.stringify(body) });
  const get = (route) => fetch(new URL(route, server.url), { headers: authed() });
  const ingest = (body, origin) =>
    fetch(new URL('/api/ingest', server.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  before(async () => {
    process.env.STAKEHOLDER_COPILOT_CLAUDE = JSON.stringify([process.execPath, FAKE]);
    workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-server-'));
    await initWorkspace(workspace, { demo: true });
    project = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-project-'));
    await fs.writeFile(path.join(project, 'CLAUDE.md'), '# Atlas project\n');
    server = await startServer({ workspace, port: 0 });
  });

  after(async () => {
    await server.close();
    delete process.env.STAKEHOLDER_COPILOT_CLAUDE;
    delete process.env.FAKE_CLAUDE_MODE;
  });

  test('serves the page with a fresh token and strict headers', async () => {
    const res = await fetch(server.url);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes(server.token));
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal((await fetch(new URL('/app.js', server.url))).status, 200);
    assert.equal((await fetch(new URL('/dev/meet', server.url))).status, 404, 'test pages only with --dev');
  });

  test('the API needs the token, a local Host and no foreign Origin', async () => {
    assert.equal((await fetch(new URL('/api/state', server.url))).status, 401);
    const status = await new Promise((resolve, reject) => {
      const req = http.request(server.url, { headers: { Host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
    assert.equal((await fetch(new URL('/api/state', server.url), { headers: authed({ Origin: 'https://evil.example' }) })).status, 403);
  });

  test('state: demo people, the live transcript from live.txt, settings and Claude status', async () => {
    const data = await (await get('/api/state')).json();
    assert.equal(data.stakeholders.length, 3);
    assert.equal(data.live.lines.length, 7);
    assert.equal(data.live.lines.at(-1).speaker, 'Maya Chen');
    assert.equal(data.live.lines[3].me, true);
    assert.equal(data.settings.models.insights, 'haiku');
    assert.equal(data.project, null);
    assert.equal(data.claude.ok, true);
  });

  test('ping works without the token, for the extension popup', async () => {
    const data = await (await fetch(new URL('/api/ping', server.url))).json();
    assert.equal(data.app, 'stakeholder-copilot');
    assert.equal(data.workspace, path.basename(workspace));
  });

  test('ingest: accepts the extension and local tools, refuses web pages', async () => {
    const payload = { platform: 'meet', title: 'Atlas check-in', meetingKey: 'meet:/abc', inMeeting: true, captionsOn: true, events: [] };
    assert.equal((await ingest(payload, 'chrome-extension://abcdefghijklmnop')).status, 200);
    assert.equal((await ingest(payload)).status, 200);
    assert.equal((await ingest(payload, 'https://evil.example')).status, 403);
  });

  test('captions flow to the cue card as live events, and your own lines map to you', async () => {
    const watching = watchEvents(server, (events) => events.some((e) => e.event === 'transcript' && e.data.lines.length));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ingest(
      {
        platform: 'meet',
        title: 'Atlas check-in',
        meetingKey: 'meet:/abc',
        inMeeting: true,
        captionsOn: true,
        selfName: 'Alex Tran',
        events: [
          { id: 'k.0', speaker: 'Tom Okafor', text: 'Is the licence approved yet', final: false },
          { id: 'k.0', speaker: 'Tom Okafor', text: 'Is the licence approved yet?', final: true },
          { id: 'k.1', speaker: 'Alex Tran', text: 'Not yet, Friday.', final: true },
        ],
      },
      'chrome-extension://abc',
    );
    const events = await watching;
    const transcript = events.find((e) => e.event === 'transcript' && e.data.lines.length);
    assert.deepEqual(transcript.data.lines.map((line) => [line.speaker, line.me]), [
      ['Tom Okafor', false],
      ['Me', true],
    ]);
    const state = await (await get('/api/state')).json();
    assert.equal(state.live.extension.platform, 'meet');
    assert.equal(state.live.lines.length, 2, 'the demo lines from an earlier meeting were archived');
    assert.ok(state.transcripts.length >= 1);
  });

  test('ask: streams an answer card', async () => {
    const res = await post('/api/ask', { question: 'budget?', who: 'tom' });
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const events = await readStream(res);
    assert.equal(events[0].event, 'start');
    assert.equal(events[0].data.who, 'Tom Okafor');
    assert.equal(events[0].data.pass, 'quick');
    assert.ok(!events.some((e) => e.event === 'tool'), 'the quick pass answers from the prompt, without tools');
    assert.equal(events.at(-1).event, 'done');
    assert.equal(events.at(-1).data.pass, 'quick');
    assert.match(events.at(-1).data.text, /\*\*They want to know:\*\*/);
    assert.match(events.at(-1).data.text, /\*\*Say:\*\*/);
    assert.match(events.at(-1).data.text, /\*\*How to say it:\*\*/);
    assert.equal((await post('/api/ask', 'hi', { 'Content-Type': 'text/plain' })).status, 415);
  });

  test('automatic answers: a question heard in the meeting gets a card on the event stream', async () => {
    assert.equal((await post('/api/settings', { autoAnswer: true })).status, 200);
    const watching = watchEvents(server, (events) => events.some((e) => e.event === 'ask-done'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ingest({ platform: 'meet', title: 'Atlas check-in', meetingKey: 'meet:/abc', inMeeting: true, captionsOn: true, events: [{ id: 'q.0', speaker: 'Maya Chen', text: 'Will search still ship in January?', final: true }] });
    const events = await watching;
    const start = events.find((e) => e.event === 'ask-start');
    assert.equal(start.data.trigger, 'auto');
    assert.equal(start.data.who, 'Maya Chen');
    assert.equal(start.data.question, 'Will search still ship in January?');
    const done = events.find((e) => e.event === 'ask-done').data.text;
    assert.match(done, /Say:/);
    assert.match(done, /\*\*Heard as:\*\* Will search still ship in January\?/, 'questions from captions are corrected and shown');
    await post('/api/settings', { autoAnswer: false });
  });

  test('live read of the room', async () => {
    const res = await post('/api/insights', {});
    const insights = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(insights.people.map((p) => p.name), ['Tom Okafor', 'Maya Chen']);
    assert.match(insights.coach, /date first/);
    const state = await (await get('/api/state')).json();
    assert.equal(state.live.insights.people.length, 2);
  });

  test('projects: list, connect, and Claude then reads the project with its CLAUDE.md', async () => {
    const list = await (await get('/api/projects')).json();
    assert.ok(Array.isArray(list.projects));
    assert.equal((await post('/api/project', { path: '/definitely/not/here' })).status, 400);
    const connected = await (await post('/api/project', { path: project })).json();
    assert.equal(connected.project.path, project);
    assert.equal(connected.project.hasClaudeMd, true);

    process.env.FAKE_CLAUDE_MODE = 'echo';
    const quick = await readStream(await post('/api/ask', { question: 'what does the project say?' }));
    const events = await readStream(await post('/api/ask', { question: 'what does the project say?', deep: true }));
    delete process.env.FAKE_CLAUDE_MODE;
    const quickText = quick.at(-1).data.text;
    assert.ok(!quickText.includes('--add-dir'), 'the quick pass reads no files');
    assert.match(quickText, /--tools {2}--system-prompt You write live answer cards/);
    assert.match(quickText, /--effort low/, 'balanced speed: low effort');
    const text = events.at(-1).data.text;
    assert.ok(text.includes(`--add-dir ${project}`), text);
    assert.ok(text.endsWith('claudemd=1'), 'the project CLAUDE.md is loaded');
    const config = JSON.parse(await fs.readFile(path.join(workspace, 'copilot.config.json'), 'utf8'));
    assert.equal(config.project, project);
  });

  test('a question the notes answer stays quick, and a project search is offered', async () => {
    const events = await readStream(await post('/api/ask', { question: 'budget?' }));
    assert.ok(!events.some((e) => e.event === 'deep'));
    assert.equal(events.at(-1).data.pass, 'quick');
    assert.equal(events.at(-1).data.canSearch, true);
  });

  test('a question not in the notes: the quick card says so, then the project search answers it', async () => {
    const events = await readStream(await post('/api/ask', { question: 'What does the 2027 roadmap commit to?' }));
    const names = events.map((e) => e.event);
    assert.ok(names.includes('deep'), names.join(' '));
    assert.match(events.find((e) => e.event === 'deep').data.quick, /not in my notes/);
    assert.ok(names.indexOf('deep') < names.indexOf('tool'), 'the search starts after the quick pass');
    const done = events.at(-1);
    assert.equal(done.event, 'done');
    assert.equal(done.data.pass, 'deep');
    assert.match(done.data.text, /docs\/roadmap\.md/);
  });

  test('answer speed: fastest uses Haiku 4.5 with thinking off for the quick pass', async () => {
    const { settings } = await (await post('/api/settings', { speed: 'fast' })).json();
    assert.equal(settings.speed, 'fast');
    process.env.FAKE_CLAUDE_MODE = 'echo';
    const events = await readStream(await post('/api/ask', { question: 'budget?' }));
    delete process.env.FAKE_CLAUDE_MODE;
    assert.equal(events[0].data.model, 'claude-haiku-4-5');
    const text = events.at(-1).data.text;
    assert.match(text, /--model claude-haiku-4-5/);
    assert.match(text, /thinking=0;/);
    assert.ok(!text.includes('--effort'), 'no effort flag for Haiku 4.5');
    const unknown = await (await post('/api/settings', { speed: 'turbo' })).json();
    assert.equal(unknown.settings.speed, 'balanced', 'an unknown speed falls back to balanced');
  });

  test('settings are validated and saved to copilot.config.json', async () => {
    const { settings } = await (await post('/api/settings', { me: 'Alex', meAliases: ['You', 'Alex Tran'], insightsEverySeconds: 5, models: { ask: 'sonnet', prep: 'rm -rf /' } })).json();
    assert.equal(settings.me, 'Alex');
    assert.deepEqual(settings.meAliases, ['You', 'Alex Tran']);
    assert.equal(settings.insightsEverySeconds, 75);
    assert.equal(settings.models.ask, 'sonnet');
    assert.equal(settings.models.prep, 'opus');
    const config = JSON.parse(await fs.readFile(path.join(workspace, 'copilot.config.json'), 'utf8'));
    assert.equal(config.me, 'Alex');
    await post('/api/settings', { me: 'Me', models: { ask: 'haiku' } });
  });

  test('people: a new voice gets a profile from the template, once', async () => {
    const { person } = await (await post('/api/people', { name: 'Linh Phạm' })).json();
    assert.equal(person.id, 'linh-pham');
    assert.equal(person.name, 'Linh Phạm');
    assert.deepEqual(person.howToAnswer, [], 'no template placeholder text in a new profile');
    assert.equal(person.preferredFormat, '');
    const again = await (await post('/api/people', { name: 'linh phạm' })).json();
    assert.equal(again.person.id, 'linh-pham');
    assert.equal((await post('/api/people', { name: '  ' })).status, 400);
  });

  test('prep: streams progress, writes the brief, and the brief can be shown', async () => {
    const events = await readStream(await post('/api/prep', { details: 'Atlas check-in: budget and launch date', attendees: ['tom', 'Maya Chen'] }));
    const done = events.at(-1);
    assert.equal(done.event, 'done');
    const brief = `meetings/${today}-fake-brief.md`;
    assert.ok(done.data.changed.includes(brief), JSON.stringify(done.data.changed));
    const file = await (await get(`/api/file?path=${encodeURIComponent(brief)}`)).json();
    assert.match(file.text, /^# Brief/);
    assert.equal((await post('/api/prep', {})).status, 400);
  });

  test('project brief: built from the project and its sessions, then used by answers', async () => {
    const events = await readStream(await post('/api/project/digest', {}));
    assert.equal(events.at(-1).event, 'done');
    const state = await (await get('/api/state')).json();
    assert.match(state.brief.file, /^projects\/skc-project-.*\.md$/);
    process.env.FAKE_CLAUDE_MODE = 'echo';
    const echo = await readStream(await post('/api/ask', { question: 'what is the project?' }));
    delete process.env.FAKE_CLAUDE_MODE;
    assert.match(echo.at(-1).data.text, /^chars=\d+/);
  });

  test('notes: for this meeting, optionally kept in my-notes.md, and used by answers', async () => {
    const watching = watchEvents(server, (events) => events.some((e) => e.event === 'notes'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const added = await (await post('/api/notes', { text: 'Focus on the POC price', keep: true })).json();
    assert.equal(added.kept, true);
    assert.equal((await watching).find((e) => e.event === 'notes').data.notes.at(-1).text, 'Focus on the POC price');
    assert.match(await fs.readFile(path.join(workspace, 'my-notes.md'), 'utf8'), /Focus on the POC price/);
    assert.equal((await post('/api/notes', { text: ' ' })).status, 400);
    const state = await (await get('/api/state')).json();
    assert.equal(state.live.notes.at(-1).text, 'Focus on the POC price');
  });

  test('wrap-up nudge: a long stretch of my own talking, cleared when someone else speaks', async () => {
    const watching = watchEvents(server, (events) => events.filter((e) => e.event === 'nudge').length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    const call = { platform: 'meet', title: 'Atlas check-in', meetingKey: 'meet:/abc', inMeeting: true, captionsOn: true };
    await ingest({ ...call, events: [{ id: 'w.0', speaker: 'You', text: long, final: true }] });
    await ingest({ ...call, events: [{ id: 'w.1', speaker: 'Tom Okafor', text: 'Thanks, that is clear.', final: true }] });
    const nudges = (await watching).filter((e) => e.event === 'nudge');
    assert.equal(nudges[0].data.kind, 'wrap-up');
    assert.ok(nudges[0].data.words >= 80);
    assert.equal(nudges[1].data.kind, 'clear');
    const state = await (await get('/api/state')).json();
    assert.ok(state.live.talk.myWords >= 80);
    assert.ok(state.live.talk.longestRun >= 80);
    assert.equal(state.live.talk.myRun, 0, 'Tom spoke, so my stretch ended');
  });

  test('file endpoint: only Markdown and text inside the workspace', async () => {
    assert.equal((await get('/api/file?path=copilot.config.json')).status, 400);
    assert.notEqual((await get(`/api/file?path=${encodeURIComponent('../../../../etc/hosts.txt')}`)).status, 200);
    assert.equal((await get('/api/file?path=facts.md')).status, 200);
  });

  test('debrief: ends the live meeting, archives the transcript, updates profiles and the coaching log', async () => {
    const events = await readStream(await post('/api/debrief', {}));
    const start = events.find((e) => e.event === 'start');
    assert.match(start.data.file, /^transcripts\/\d{4}-\d\d-\d\d-\d{4}-atlas-check-in(-\d+)?\.txt$/);
    const done = events.at(-1);
    assert.equal(done.event, 'done');
    assert.ok(done.data.changed.includes('coaching-log.md'));
    assert.ok(done.data.changed.includes('stakeholders/tom-okafor.md'));
    const state = await (await get('/api/state')).json();
    assert.equal(state.live.lines.length, 0);
    assert.ok(state.transcripts.some((t) => t.file === start.data.file));
    assert.equal((await post('/api/debrief', {})).status, 400, 'nothing left to debrief');
    const saved = await readStream(await post('/api/debrief', { file: start.data.file }));
    assert.equal(saved.at(-1).event, 'done');
    assert.equal((await post('/api/debrief', { file: '../copilot.config.json' })).status, 400);
  });

  test('transcript: pasted lines keep their own speakers', async () => {
    const res = await post('/api/transcript', { text: '[10:01:00] Priya Nair: Is the rollback tested?\nsomething without a speaker', speaker: 'Tom Okafor' });
    assert.deepEqual(await res.json(), { added: 2 });
    const tail = await (await get('/api/transcript?lines=2')).json();
    assert.deepEqual(tail.lines.map((l) => [l.speaker, l.text]), [
      ['Priya Nair', 'Is the rollback tested?'],
      ['Tom Okafor', 'something without a speaker'],
    ]);
  });
});

describe('dev mode', () => {
  test('serves the fake Meet and Teams pages and the extension scripts', async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-dev-'));
    await initWorkspace(workspace, { demo: true });
    const server = await startServer({ workspace, port: 0, dev: true });
    try {
      for (const route of ['/dev/meet', '/dev/teams', '/dev/extension/captions-core.js', '/dev/extension/meet.js', '/dev/extension/teams.js', '/dev/mock/chrome-shim.js']) {
        assert.equal((await fetch(new URL(route, server.url))).status, 200, route);
      }
      const same = await fetch(new URL('/api/ingest', server.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url.replace(/\/$/, '') },
        body: JSON.stringify({ platform: 'meet', events: [] }),
      });
      assert.equal(same.status, 200, 'the fake pages post captions from the same origin');
    } finally {
      await server.close();
    }
  });
});
