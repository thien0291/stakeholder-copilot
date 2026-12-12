import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initWorkspace, resolveWorkspace } from './workspace.js';
import { startServer } from './server.js';
import { cmdAsk, cmdTask } from './commands.js';
import { runDoctor, printDoctor } from './doctor.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const BOOLEAN_FLAGS = new Set(['demo', 'open', 'help', 'version', 'no-transcript', 'dev']);
const VALUE_FLAGS = new Set(['workspace', 'model', 'port', 'who']);
const SHORT_FLAGS = { h: 'help', v: 'version', w: 'workspace', m: 'model' };

export function help() {
  return `stakeholder-copilot ${pkg.version}: an honest meeting copilot on top of Claude Code

Usage:
  stakeholder-copilot init [folder] [--demo]        Create a private workspace (default: ./my-meetings)
  stakeholder-copilot serve [--port 4317] [--open]  Start the cue card at http://127.0.0.1:4317
  stakeholder-copilot ask ["question"] [--who name] [--no-transcript]
                                                    One answer card in the terminal
  stakeholder-copilot prep <agenda.md | "text">     Write a meeting brief (Opus by default)
  stakeholder-copilot debrief <transcript.txt>      Summary, profile updates and coaching
  stakeholder-copilot doctor                        Check Node, Claude Code, login and workspace
  stakeholder-copilot extension                     How to install the Meet and Teams caption extension

Options:
  -w, --workspace <folder>  Workspace (default: current folder or $STAKEHOLDER_COPILOT_WORKSPACE)
  -m, --model <name>        Model for this run: haiku, sonnet, opus or a full model name
  -h, --help                Show this help
  -v, --version             Show the version

serve --dev also serves fake Meet and Teams pages (/dev/meet, /dev/teams) for testing.
Inside Claude Code you can also run /prep, /ask and /debrief in the workspace.
Docs: https://github.com/thien0291/stakeholder-copilot`;
}

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    let key;
    let value;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (eq !== -1) value = arg.slice(eq + 1);
    } else if (/^-[A-Za-z]$/.test(arg)) {
      key = SHORT_FLAGS[arg[1]];
      if (!key) throw new Error(`Unknown option ${arg}. Run: stakeholder-copilot --help`);
    } else {
      positional.push(arg);
      continue;
    }
    if (!BOOLEAN_FLAGS.has(key) && !VALUE_FLAGS.has(key)) throw new Error(`Unknown option --${key}. Run: stakeholder-copilot --help`);
    if (value === undefined) {
      if (BOOLEAN_FLAGS.has(key)) value = true;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        value = argv[i + 1];
        i += 1;
      } else throw new Error(`Option --${key} needs a value`);
    }
    flags[key] = value;
  }
  return { positional, flags };
}

function openBrowser(url) {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // opening a browser is a convenience only
  }
}

async function init(rest, flags) {
  const target = rest[0] || flags.workspace || 'my-meetings';
  const { dir, created, skipped } = await initWorkspace(target, { demo: Boolean(flags.demo) });
  const relative = path.relative(process.cwd(), dir);
  const shown = !relative ? '.' : relative.startsWith('..') || path.isAbsolute(relative) ? dir : relative;
  const arg = /[\s"'$`\\]/.test(shown) ? `"${shown.replace(/(["\\$`])/g, '\\$1')}"` : shown;
  console.log(`✓ Workspace ready: ${dir}`);
  console.log(`  ${created.length} file(s) created${skipped.length ? `, ${skipped.length} existing file(s) left untouched` : ''}`);
  if (flags.demo) console.log('  Demo data is fictional: Project Atlas with Maya, Tom and Priya.');
  console.log(`
Next steps:
  1. Fill in "About me" in ${path.join(shown, 'CLAUDE.md')} and the numbers in facts.md
  2. Add people: copy stakeholders/_template.md to stakeholders/<name>.md
  3. Start the cue card:   stakeholder-copilot serve --workspace ${arg} --open
     or use Claude Code:   cd ${arg} && claude   (then /prep, /ask, /debrief)

Keep this workspace private. It will hold notes about real people.`);
  return 0;
}

async function serve(flags) {
  const workspace = await resolveWorkspace(flags.workspace);
  const port = flags.port === undefined ? 4317 : Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be a whole number between 0 and 65535');
  if (process.env.CLAUDECODE) {
    console.warn('Note: this terminal is inside a Claude Code session. If answers fail, start the cue card from a normal terminal.');
  }
  let started;
  try {
    started = await startServer({ workspace, port, dev: Boolean(flags.dev) });
  } catch (err) {
    if (err.code === 'EADDRINUSE') throw new Error(`Port ${port} is busy. Try: --port ${port + 1}`);
    throw err;
  }
  console.log(`Cue card running at ${started.url}`);
  console.log(`Workspace: ${workspace}`);
  if (flags.dev) console.log(`Test pages: ${started.url}dev/meet and ${started.url}dev/teams`);
  console.log('Press Ctrl+C to stop.');
  if (flags.open) openBrowser(started.url);
  const stop = () => {
    started.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return undefined;
}

export async function run(argv) {
  const { positional, flags } = parseArgs(argv);
  if (flags.version) {
    console.log(pkg.version);
    return 0;
  }
  const [command, ...rest] = positional;
  if (!command || flags.help || command === 'help') {
    console.log(help());
    return 0;
  }
  switch (command) {
    case 'init':
      return init(rest, flags);
    case 'serve':
      return serve(flags);
    case 'ask': {
      const workspace = await resolveWorkspace(flags.workspace);
      await cmdAsk({ workspace, question: rest.join(' '), who: flags.who || '', useTranscript: !flags['no-transcript'], model: flags.model });
      return 0;
    }
    case 'prep':
    case 'debrief': {
      const workspace = await resolveWorkspace(flags.workspace);
      await cmdTask(command, { workspace, parts: rest, model: flags.model });
      return 0;
    }
    case 'extension': {
      const dir = fileURLToPath(new URL('../extension/', import.meta.url));
      console.log(`The caption extension is in: ${dir}

Install it once (Chrome, Edge, Brave or Arc):
  1. Open chrome://extensions (Edge: edge://extensions)
  2. Turn on "Developer mode"
  3. Click "Load unpacked" and choose the folder above

Then join a Google Meet or Microsoft Teams call in that browser (Teams: use the web app),
turn on captions, and keep the cue card running: stakeholder-copilot serve --open`);
      return 0;
    }
    case 'doctor': {
      const rows = await runDoctor({ workspaceFlag: flags.workspace });
      printDoctor(rows);
      return rows.some((row) => row.status === 'fail') ? 1 : 0;
    }
    default:
      throw new Error(`Unknown command "${command}". Run: stakeholder-copilot --help`);
  }
}
