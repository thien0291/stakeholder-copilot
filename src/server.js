import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Copilot } from './copilot.js';
import { readTail, parseLine } from './transcript.js';
import { HttpError, friendlyError } from './errors.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const UI_DIR = path.join(ROOT, 'ui');
const VERSION = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8')).version;

const JS = 'text/javascript; charset=utf-8';
const CSS = 'text/css; charset=utf-8';
const HTML = 'text/html; charset=utf-8';
const STATIC = {
  '/app.js': ['ui/app.js', JS],
  '/card.js': ['ui/card.js', JS],
  '/style.css': ['ui/style.css', CSS],
  '/favicon.svg': ['ui/favicon.svg', 'image/svg+xml'],
};
// Only with `serve --dev`: fake Meet and Teams pages that run the real extension content scripts.
const DEV_FILES = {
  '/dev/meet': ['test/mock/meet.html', HTML],
  '/dev/teams': ['test/mock/teams.html', HTML],
  '/dev/mock/chrome-shim.js': ['test/mock/chrome-shim.js', JS],
  '/dev/mock/meet-sim.js': ['test/mock/meet-sim.js', JS],
  '/dev/mock/teams-sim.js': ['test/mock/teams-sim.js', JS],
  '/dev/mock/mock.css': ['test/mock/mock.css', CSS],
  '/dev/extension/captions-core.js': ['extension/content/captions-core.js', JS],
  '/dev/extension/meet.js': ['extension/content/meet.js', JS],
  '/dev/extension/teams.js': ['extension/content/teams.js', JS],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};
const EXTENSION_ORIGIN = /^(chrome-extension|extension|moz-extension|safari-web-extension):\/\//;
const MAX_BODY = 64 * 1024;
const MAX_INGEST_BODY = 512 * 1024;

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type });
  res.end(body);
}

const sendJson = (res, status, data) => send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');

function readJson(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] ?? '').includes('application/json')) {
      reject(new HttpError(415, 'Expected application/json'));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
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

function writeEvent(res, event, data) {
  if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function openStream(res) {
  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
}

/** Stream one job's events back to the requester; stop the job if the page goes away. */
async function streamJob(res, run, stop) {
  openStream(res);
  res.on('close', () => {
    if (!res.writableFinished) stop();
  });
  try {
    await run((event, data) => writeEvent(res, event, data));
  } finally {
    res.end();
  }
}

/**
 * Start the cue card server on 127.0.0.1.
 * - The page and its API need a per-run token embedded in the page, and a local Host header
 *   (protects against other websites and DNS rebinding).
 * - The browser extension posts captions to /api/ingest without the token; only extension origins
 *   (or local tools that send no Origin) are accepted there.
 */
export async function startServer({ workspace, port = 4317, host = '127.0.0.1', dev = false }) {
  const token = crypto.randomBytes(24).toString('hex');
  const copilot = await new Copilot({ workspace }).init();
  const streams = new Set();
  copilot.on('broadcast', (event, data) => {
    for (const res of streams) writeEvent(res, event, data);
  });
  const keepAlive = setInterval(() => {
    for (const res of streams) if (!res.writableEnded) res.write(': keep-alive\n\n');
  }, 20_000);
  keepAlive.unref?.();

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
    const origin = req.headers.origin;
    const sameOrigin = Boolean(origin) && localHosts.some((h) => origin === `http://${h}`);

    if (route === 'GET /' || route === 'GET /index.html') {
      const html = await fs.readFile(path.join(UI_DIR, 'index.html'), 'utf8');
      return send(res, 200, html.replace('__COPILOT_TOKEN__', token), HTML);
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      return send(res, 200, await fs.readFile(path.join(ROOT, file)), type);
    }
    if (dev && req.method === 'GET' && DEV_FILES[url.pathname]) {
      const [file, type] = DEV_FILES[url.pathname];
      return send(res, 200, await fs.readFile(path.join(ROOT, file)), type);
    }

    // ---- browser extension (no token: the extension can't read the page)
    if (route === 'GET /api/ping') {
      const project = await copilot.project();
      return sendJson(res, 200, {
        ok: true,
        app: 'stakeholder-copilot',
        version: VERSION,
        workspace: path.basename(copilot.workspace),
        project: project?.name ?? null,
        meeting: (({ key, ...meeting }) => meeting)(copilot.live.status().meeting), // the meeting link stays private
      });
    }
    if (route === 'POST /api/ingest') {
      if (origin && !EXTENSION_ORIGIN.test(origin) && !sameOrigin) {
        return sendJson(res, 403, { error: 'Only the stakeholder-copilot browser extension can send captions.' });
      }
      return sendJson(res, 200, await copilot.live.ingest(await readJson(req, MAX_INGEST_BODY)));
    }

    if (!url.pathname.startsWith('/api/')) return send(res, 404, 'Not found');

    // ---- cue card API (same origin + token)
    const given = req.headers['x-copilot-token'] ?? (route === 'GET /api/events' ? url.searchParams.get('token') : null);
    if (given !== token) return sendJson(res, 401, { error: 'This page is out of date. Reload it.' });
    if (origin && !sameOrigin) return sendJson(res, 403, { error: 'Cross-origin request blocked.' });

    switch (route) {
      case 'GET /api/events': {
        openStream(res);
        streams.add(res);
        res.on('close', () => streams.delete(res));
        writeEvent(res, 'status', copilot.live.status());
        return undefined;
      }
      case 'GET /api/state':
        return sendJson(res, 200, await copilot.state({ recheck: url.searchParams.get('recheck') === '1' }));
      case 'GET /api/transcript': {
        const tail = await readTail(copilot.live.transcriptPath, clampInt(url.searchParams.get('lines'), 1, 200, 12));
        return sendJson(res, 200, { file: copilot.cfg.transcriptFile, exists: tail.exists, total: tail.total, lines: tail.lines.map(parseLine) });
      }
      case 'POST /api/transcript': {
        const body = await readJson(req);
        const added = await copilot.addTranscriptText(body.text, body.speaker);
        if (!added) return sendJson(res, 400, { error: 'Nothing to add.' });
        return sendJson(res, 200, { added });
      }
      case 'POST /api/ask': {
        const body = await readJson(req);
        const plan = await copilot.planAsk({ question: text(body.question, 2000), who: text(body.who, 120), useTranscript: body.useTranscript !== false, hint: text(body.hint, 1000), deep: body.deep === true, heard: body.heard === true });
        return streamJob(res, (emit) => copilot.runAsk(plan, emit), () => copilot.stopAsk());
      }
      case 'POST /api/ask/stop':
        copilot.stopAsk();
        return sendJson(res, 200, { ok: true });
      case 'POST /api/notes': {
        const body = await readJson(req);
        return sendJson(res, 200, await copilot.addNote({ text: body.text, keep: body.keep === true }));
      }
      case 'POST /api/insights':
        return sendJson(res, 200, await copilot.runInsights());
      case 'GET /api/file':
        return sendJson(res, 200, await copilot.readWorkspaceFile(url.searchParams.get('path') ?? ''));
      case 'GET /api/projects':
        return sendJson(res, 200, { projects: await copilot.listProjects(), current: await copilot.project() });
      case 'POST /api/project': {
        const body = await readJson(req);
        return sendJson(res, 200, { project: await copilot.setProject(text(body.path, 2000)) });
      }
      case 'POST /api/settings':
        return sendJson(res, 200, { settings: await copilot.saveSettings(await readJson(req)) });
      case 'POST /api/people': {
        const body = await readJson(req);
        return sendJson(res, 200, { person: await copilot.addPerson(body.name) });
      }
      case 'POST /api/meeting/new': {
        const body = await readJson(req);
        return sendJson(res, 200, { archived: await copilot.newMeeting(text(body.title, 160)) });
      }
      case 'POST /api/prep':
      case 'POST /api/debrief': {
        const kind = route === 'POST /api/prep' ? 'prep' : 'debrief';
        const plan = await copilot.planTask(kind, await readJson(req));
        return streamJob(res, (emit) => copilot.runTask(plan, emit), () => copilot.stopTask());
      }
      case 'POST /api/project/digest': {
        const plan = await copilot.planDigest();
        return streamJob(res, (emit) => copilot.runTask(plan, emit), () => copilot.stopTask());
      }
      case 'POST /api/task/stop':
        copilot.stopTask();
        return sendJson(res, 200, { ok: true });
      default:
        return sendJson(res, 404, { error: 'Unknown endpoint.' });
    }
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
    copilot,
    url: `http://127.0.0.1:${boundPort}/`,
    close: () =>
      new Promise((resolve) => {
        clearInterval(keepAlive);
        copilot.close();
        for (const res of streams) res.end();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
