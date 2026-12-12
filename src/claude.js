import { spawn } from 'node:child_process';
import path from 'node:path';

export const NOT_FOUND =
  'Claude Code CLI not found. Install it (https://code.claude.com/docs) and sign in with: claude auth login';

export const ASK_TOOLS = 'Read,Grep,Glob';
export const TASK_TOOLS = 'Read,Grep,Glob,Edit,Write';

// Print mode with streaming JSON. --strict-mcp-config without --mcp-config = no MCP servers:
// faster start-up, and a smaller surface for prompt injection from transcripts.
const STREAM = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--strict-mcp-config'];

const addDir = (project) => (project ? ['--add-dir', project] : []);

/**
 * Live answers: read-only tools. "dontAsk" refuses anything that would need approval, so Claude can
 * read the workspace and the connected project (--add-dir) but nothing else on disk.
 * No session files: live calls would otherwise flood the user's Claude Code history.
 */
const effortArgs = (effort) => (effort ? ['--effort', effort] : []);

export function askArgs(model, { project, effort } = {}) {
  return [...STREAM, '--no-session-persistence', '--model', model, '--tools', ASK_TOOLS, '--permission-mode', 'dontAsk', '--max-turns', '10', ...effortArgs(effort), ...addDir(project)];
}

/**
 * Prep / debrief: may edit files, but only inside the workspace. The connected project is readable
 * through --add-dir; edits there are refused because only workspace edits are allowed.
 */
export function taskArgs(model, { workspace = '.', project } = {}) {
  const ws = path.resolve(workspace);
  return [
    ...STREAM,
    '--model', model,
    '--tools', TASK_TOOLS,
    '--permission-mode', 'dontAsk',
    '--allowedTools', `Edit(/${ws}/**)`, `Write(/${ws}/**)`,
    '--max-turns', '40',
    ...addDir(project),
  ];
}

/** Quick answer card: no tools, a small system prompt, one turn. Answers from what's in the prompt. */
export const QUICK_SYSTEM_PROMPT =
  "You write live answer cards for one person in a meeting. Answer only from the information in the user's message. Follow its format exactly, with nothing before or after the card. Write the card straight away, without deliberating or planning first: the person needs it within seconds.";

export function quickArgs(model, { effort } = {}) {
  return [...STREAM, '--no-session-persistence', '--model', model, '--tools', '', '--system-prompt', QUICK_SYSTEM_PROMPT, '--max-turns', '1', ...effortArgs(effort)];
}

/** Live read of the room: no tools, a small custom system prompt, one turn. */
export function insightsArgs(model, systemPrompt, { effort } = {}) {
  return [...STREAM, '--no-session-persistence', '--model', model, '--tools', '', '--system-prompt', systemPrompt, '--max-turns', '1', ...effortArgs(effort)];
}

/**
 * Which executable to run. Tests (or unusual installs) can set STAKEHOLDER_COPILOT_CLAUDE to a path,
 * or to a JSON array such as ["node", "/path/to/fake-claude.js"].
 */
export function resolveClaudeCommand(env = process.env) {
  const override = env.STAKEHOLDER_COPILOT_CLAUDE?.trim();
  if (!override) return { command: 'claude', prefix: [] };
  if (override.startsWith('[')) {
    const parts = JSON.parse(override);
    if (!Array.isArray(parts) || parts.length === 0 || !parts.every((part) => typeof part === 'string')) {
      throw new Error('STAKEHOLDER_COPILOT_CLAUDE must be a path or a JSON array of strings');
    }
    return { command: parts[0], prefix: parts.slice(1) };
  }
  return { command: override, prefix: [] };
}

const toolDetail = (input = {}) => String(input.file_path ?? input.path ?? input.pattern ?? '');

/**
 * Parse `claude -p --output-format stream-json` (one JSON object per line) into simple events:
 * init · turn (a new model turn starts) · text (streamed text) · tool · result.
 */
export function createStreamParser(onEvent) {
  let buffer = '';
  let streamedText = false;

  const handle = (msg) => {
    switch (msg?.type) {
      case 'system':
        if (msg.subtype === 'init') onEvent({ type: 'init', model: msg.model ?? null, sessionId: msg.session_id ?? null });
        break;
      case 'stream_event': {
        const event = msg.event ?? {};
        if (event.type === 'message_start') onEvent({ type: 'turn' });
        else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
          streamedText = true;
          onEvent({ type: 'text', text: event.delta.text });
        }
        break;
      }
      case 'assistant':
        for (const block of msg.message?.content ?? []) {
          if (block?.type === 'tool_use') onEvent({ type: 'tool', name: block.name, detail: toolDetail(block.input) });
          // Without partial messages, text only arrives here. Error messages are reported by `result`.
          else if (block?.type === 'text' && block.text && !streamedText && !msg.error) onEvent({ type: 'text', text: block.text });
        }
        break;
      case 'result':
        onEvent({
          type: 'result',
          // Note: Claude Code can report subtype "success" together with is_error: true.
          ok: msg.is_error !== true && (msg.subtype === undefined || msg.subtype === 'success'),
          // Error results carry `errors` instead of `result`.
          text: typeof msg.result === 'string' ? msg.result : Array.isArray(msg.errors) ? msg.errors.join('\n') : '',
          subtype: msg.subtype ?? null,
          durationMs: msg.duration_ms ?? null,
          costUsd: msg.total_cost_usd ?? null,
          turns: msg.num_turns ?? null,
          sessionId: msg.session_id ?? null,
        });
        break;
      default:
        break;
    }
  };

  const parse = (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not JSON (for example a warning line); ignore
    }
    handle(msg);
  };

  return {
    push(chunk) {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) parse(line);
      }
    },
    end() {
      const line = buffer.trim();
      buffer = '';
      if (line) parse(line);
    },
  };
}

/**
 * Run Claude Code once. The prompt goes through stdin (never a shell, never the command line).
 * Resolves { aborted, result, code, stderr }; rejects if Claude can't start or returns no result.
 */
export function runClaude({ cwd, args, input = '', onEvent = () => {}, signal, timeoutMs = 120_000, env = process.env }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let timedOut = false;
    let result = null;
    let stderr = '';
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    let child;
    try {
      const { command, prefix } = resolveClaudeCommand();
      child = spawn(command, [...prefix, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      finish(reject, err);
      return;
    }

    timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);

    const parser = createStreamParser((event) => {
      if (event.type === 'result') result = event;
      try {
        onEvent(event);
      } catch {
        // a listener error must not break the run
      }
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => parser.push(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    child.on('error', (err) => finish(reject, err.code === 'ENOENT' ? new Error(NOT_FOUND) : err));
    child.on('close', (code) => {
      parser.end();
      if (signal?.aborted) return finish(resolve, { aborted: true, result, code, stderr });
      if (timedOut) return finish(reject, new Error(`Claude took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`));
      if (result) return finish(resolve, { aborted: false, result, code, stderr });
      const tail = stderr.trim().split('\n').slice(-6).join('\n');
      return finish(reject, new Error(tail || `Claude Code exited with code ${code} and no answer.`));
    });

    if (signal) {
      const onAbort = () => child.kill('SIGTERM');
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdin.on('error', () => {}); // EPIPE if Claude exits before reading everything
    child.stdin.end(input);
  });
}

function runQuick(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      const { command, prefix } = resolveClaudeCommand();
      child = spawn(command, [...prefix, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Is the CLI installed? → { ok, version } or { ok: false, message } */
export async function checkClaude({ timeoutMs = 10_000 } = {}) {
  try {
    const { code, stdout, stderr } = await runQuick(['--version'], timeoutMs);
    if (code === 0) return { ok: true, version: stdout.trim().split('\n')[0] };
    return { ok: false, message: (stderr || stdout).trim().split('\n')[0] || `claude --version exited with ${code}` };
  } catch (err) {
    return { ok: false, message: err.code === 'ENOENT' ? NOT_FOUND : err.message };
  }
}

/** Is the CLI signed in? Uses `claude auth status` (JSON), which costs no tokens. */
export async function checkAuth({ timeoutMs = 10_000 } = {}) {
  try {
    const { code, stdout } = await runQuick(['auth', 'status', '--json'], timeoutMs);
    let info = null;
    try {
      info = JSON.parse(stdout);
    } catch {
      info = null;
    }
    const loggedIn = typeof info?.loggedIn === 'boolean' ? info.loggedIn : code === 0;
    if (loggedIn) return { ok: true, detail: `signed in${info?.authMethod ? ` (${info.authMethod})` : ''}` };
    return { ok: false, detail: 'not signed in. Run: claude auth login' };
  } catch (err) {
    return { ok: false, detail: err.code === 'ENOENT' ? NOT_FOUND : err.message };
  }
}
