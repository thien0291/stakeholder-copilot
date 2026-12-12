import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { loadStakeholders, findStakeholder } from './stakeholders.js';
import { readTail, appendTranscript, parseLine } from './transcript.js';
import { readSkill, readFactsInline } from './workspace.js';
import { buildAskInput, today } from './prompts.js';
import { runClaude, askArgs, checkClaude, checkAuth } from './claude.js';
import { HttpError, friendlyError } from './errors.js';

const UI_DIR = fileURLToPath(new URL('../ui/', import.meta.url));
const STATIC = {
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};
const MAX_BODY = 64 * 1024;

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type });
  res.end(body);
}

const sendJson = (res, status, data) => send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] ?? '').includes('application/json')) {
      reject(new HttpError(415, 'Expected application/json'));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Request too large'));
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/**
 * Start the cue card server on 127.0.0.1. Every API call needs the per-run token that is embedded
 * in the page, and the Host header must be local (protects against CSRF and DNS rebinding).
 */
export async function startServer({ workspace, port = 4317, host = '127.0.0.1' }) {
  const token = crypto.randomBytes(24).toString('hex');
  let currentAsk = null;
  let claudeStatus = null;

  const refreshClaudeStatus = async () => {
    const cli = await checkClaude();
    if (!cli.ok) return { ok: false, message: cli.message };
    const auth = await checkAuth();
    return auth.ok ? { ok: true, version: cli.version, detail: auth.detail } : { ok: false, version: cli.version, message: auth.detail };
  };
  const statusReady = refreshClaudeStatus().then(
    (status) => {
      claudeStatus = status;
    },
    () => {
      claudeStatus = { ok: false, message: 'Could not check the Claude Code CLI.' };
    },
  );

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, err.status ?? 500, { error: err.status ? err.message : friendlyError(err.message) });
    });
  });

  async function handle(req, res) {
    const { port: boundPort } = server.address();
    const localHosts = [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`];
    if (!localHosts.includes(req.headers.host)) return send(res, 403, 'Forbidden: unexpected Host header.');
    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /' || route === 'GET /index.html') {
      const html = await fs.readFile(path.join(UI_DIR, 'index.html'), 'utf8');
      return send(res, 200, html.replace('__COPILOT_TOKEN__', token), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return send(res, 200, await fs.readFile(path.join(UI_DIR, file)), type);
    }
    if (!url.pathname.startsWith('/api/')) return send(res, 404, 'Not found');

    if (req.headers['x-copilot-token'] !== token) return sendJson(res, 401, { error: 'This page is out of date. Reload it.' });
    const origin = req.headers.origin;
    if (origin && !localHosts.some((h) => origin === `http://${h}`)) return sendJson(res, 403, { error: 'Cross-origin request blocked.' });

    const config = await loadConfig(workspace);
    const transcriptPath = path.resolve(workspace, config.transcriptFile);

    if (route === 'GET /api/state') {
      if (url.searchParams.get('recheck') === '1') {
        claudeStatus = await refreshClaudeStatus().catch(() => ({ ok: false, message: 'Could not check the Claude Code CLI.' }));
      } else {
        await Promise.race([statusReady, new Promise((r) => setTimeout(r, 1500))]);
      }
      const [people, tail] = await Promise.all([loadStakeholders(workspace), readTail(transcriptPath, 12)]);
      return sendJson(res, 200, {
        workspace: path.basename(workspace),
        me: config.me,
        models: config.models,
        stakeholders: people,
        transcript: { file: config.transcriptFile, exists: tail.exists, total: tail.total, lines: tail.lines.map(parseLine) },
        claude: claudeStatus,
      });
    }
    if (route === 'GET /api/transcript') {
      const tail = await readTail(transcriptPath, clampInt(url.searchParams.get('lines'), 1, 200, 12));
      return sendJson(res, 200, { file: config.transcriptFile, exists: tail.exists, total: tail.total, lines: tail.lines.map(parseLine) });
    }
    if (route === 'POST /api/transcript') {
      const body = await readJson(req);
      const added = await appendTranscript(transcriptPath, text(body.text, 20_000), { speaker: text(body.speaker, 60).trim() });
      if (!added) return sendJson(res, 400, { error: 'Nothing to add.' });
      return sendJson(res, 200, { added });
    }
    if (route === 'POST /api/ask') return handleAsk(req, res, config, transcriptPath);
    return sendJson(res, 404, { error: 'Unknown endpoint.' });
  }

  async function handleAsk(req, res, config, transcriptPath) {
    const body = await readJson(req);
    const question = text(body.question, 2000);
    const who = text(body.who, 120);
    const useTranscript = body.useTranscript !== false;
    const people = await loadStakeholders(workspace);
    const person = who ? findStakeholder(people, who) : null;
    const tail = useTranscript ? await readTail(transcriptPath, config.askTranscriptLines) : { lines: [] };
    if (!question.trim() && tail.lines.length === 0) {
      return sendJson(res, 400, { error: 'Type the question. There is no live transcript to read it from.' });
    }
    const [skill, facts] = await Promise.all([readSkill(workspace, 'ask'), readFactsInline(workspace)]);
    const input = buildAskInput({ skill, facts, question, who, person, transcriptLines: tail.lines, me: config.me, today: today() });
    const model = config.models.ask;

    currentAsk?.abort(); // a new question replaces the one still running
    const controller = new AbortController();
    currentAsk = controller;

    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const emit = (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.on('close', () => {
      if (!res.writableFinished) controller.abort(); // the page went away or pressed Stop
    });

    const started = Date.now();
    emit('start', { model, who: person?.name ?? (who || null), transcriptLines: tail.lines.length });
    try {
      const { aborted, result } = await runClaude({
        cwd: workspace,
        args: askArgs(model),
        input,
        signal: controller.signal,
        timeoutMs: 120_000,
        onEvent: (event) => {
          if (event.type !== 'result') emit(event.type, event);
        },
      });
      if (aborted) emit('cancelled', {});
      else if (result?.ok) emit('done', { text: result.text, durationMs: Date.now() - started, costUsd: result.costUsd, turns: result.turns });
      else emit('error', { message: friendlyError(result?.text || 'Claude did not return an answer.') });
    } catch (err) {
      emit('error', { message: friendlyError(err.message) });
    } finally {
      if (currentAsk === controller) currentAsk = null;
      res.end();
    }
    return undefined;
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port: boundPort } = server.address();
  return {
    server,
    token,
    url: `http://127.0.0.1:${boundPort}/`,
    close: () =>
      new Promise((resolve) => {
        currentAsk?.abort();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
