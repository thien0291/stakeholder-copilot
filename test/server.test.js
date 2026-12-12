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

describe('cue card server', () => {
  let server;
  let base;
  const authed = (extra = {}) => ({ 'X-Copilot-Token': server.token, ...extra });

  before(async () => {
    process.env.STAKEHOLDER_COPILOT_CLAUDE = JSON.stringify([process.execPath, FAKE]);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skc-server-'));
    await initWorkspace(dir, { demo: true });
    server = await startServer({ workspace: dir, port: 0 });
    base = server.url;
  });

  after(async () => {
    await server.close();
    delete process.env.STAKEHOLDER_COPILOT_CLAUDE;
  });

  test('serves the page with a fresh token and strict headers', async () => {
    const res = await fetch(base);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes(server.token));
    assert.ok(!html.includes('__COPILOT_TOKEN__'));
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal((await fetch(new URL('/app.js', base))).status, 200);
    assert.equal((await fetch(new URL('/../package.json', base))).status, 404);
  });

  test('rejects API calls without the token', async () => {
    assert.equal((await fetch(new URL('/api/state', base))).status, 401);
  });

  test('rejects a foreign Host header (DNS rebinding)', async () => {
    const status = await new Promise((resolve, reject) => {
      const req = http.request(base, { headers: { Host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  });

  test('rejects cross-origin API calls', async () => {
    const res = await fetch(new URL('/api/state', base), { headers: authed({ Origin: 'https://evil.example' }) });
    assert.equal(res.status, 403);
  });

  test('state: demo people, transcript and Claude status', async () => {
    const data = await (await fetch(new URL('/api/state', base), { headers: authed() })).json();
    assert.equal(data.stakeholders.length, 3);
    assert.equal(data.me, 'Me');
    assert.equal(data.transcript.exists, true);
    assert.equal(data.transcript.lines.at(-1).speaker, 'Maya Chen');
    assert.equal(data.claude.ok, true);
  });

  test('ask: streams an answer card as server-sent events', async () => {
    const res = await fetch(new URL('/api/ask', base), {
      method: 'POST',
      headers: authed({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ question: 'budget?', who: 'tom' }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const body = await res.text();
    const events = [...body.matchAll(/^event: (\w+)$/gm)].map((match) => match[1]);
    assert.equal(events[0], 'start');
    assert.ok(events.includes('tool'));
    assert.ok(events.includes('text'));
    assert.equal(events.at(-1), 'done');
    assert.match(body, /"who":"Tom Okafor"/);
    assert.match(body, /\*\*Say:\*\*/);
  });

  test('ask: refuses requests that are not JSON', async () => {
    const res = await fetch(new URL('/api/ask', base), { method: 'POST', headers: authed({ 'Content-Type': 'text/plain' }), body: 'hi' });
    assert.equal(res.status, 415);
  });

  test('transcript: pasted lines are appended with the speaker', async () => {
    const res = await fetch(new URL('/api/transcript', base), {
      method: 'POST',
      headers: authed({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ text: 'Is the rollback tested yet?', speaker: 'Priya Nair' }),
    });
    assert.deepEqual(await res.json(), { added: 1 });
    const tail = await (await fetch(new URL('/api/transcript?lines=1', base), { headers: authed() })).json();
    assert.equal(tail.lines.length, 1);
    assert.equal(tail.lines[0].speaker, 'Priya Nair');
    assert.equal(tail.lines[0].text, 'Is the rollback tested yet?');
  });
});
