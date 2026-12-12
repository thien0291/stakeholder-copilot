import fs from 'node:fs/promises';
import path from 'node:path';
import { checkClaude, checkAuth } from './claude.js';
import { loadConfig } from './config.js';
import { loadStakeholders } from './stakeholders.js';
import { resolveWorkspace } from './workspace.js';

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Returns rows of { status: 'ok' | 'warn' | 'fail', label, detail }. */
export async function runDoctor({ workspaceFlag } = {}) {
  const rows = [];
  const add = (status, label, detail = '') => rows.push({ status, label, detail });

  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 20 ? 'ok' : 'fail', 'Node.js', major >= 20 ? process.version : `${process.version} (need 20 or newer)`);

  const cli = await checkClaude();
  add(cli.ok ? 'ok' : 'fail', 'Claude Code CLI', cli.ok ? cli.version : cli.message);
  if (cli.ok) {
    const auth = await checkAuth();
    add(auth.ok ? 'ok' : 'fail', 'Claude login', auth.detail);
  }
  if (process.env.CLAUDECODE) add('warn', 'Terminal', 'inside a Claude Code session; start the cue card from a normal terminal');

  let workspace = null;
  try {
    workspace = await resolveWorkspace(workspaceFlag);
    add('ok', 'Workspace', workspace);
  } catch (err) {
    add('warn', 'Workspace', err.message.split('\n')[0]);
  }
  if (!workspace) return rows;

  for (const file of ['CLAUDE.md', 'facts.md']) {
    add((await exists(path.join(workspace, file))) ? 'ok' : 'warn', file, (await exists(path.join(workspace, file))) ? 'found' : 'missing; run init again to restore it');
  }
  try {
    const config = await loadConfig(workspace);
    add('ok', 'Config', `ask=${config.models.ask} · prep=${config.models.prep} · debrief=${config.models.debrief} · me="${config.me}"`);
    const transcript = path.resolve(workspace, config.transcriptFile);
    add('ok', 'Transcript', (await exists(transcript)) ? config.transcriptFile : `${config.transcriptFile} (not created yet; that's fine)`);
  } catch (err) {
    add('fail', 'Config', err.message);
  }
  const people = await loadStakeholders(workspace);
  add(people.length ? 'ok' : 'warn', 'Stakeholders', people.length ? `${people.length} profile(s)` : 'none yet; copy stakeholders/_template.md');
  for (const skill of ['prep', 'ask', 'debrief']) {
    const file = path.join(workspace, '.claude', 'skills', skill, 'SKILL.md');
    add((await exists(file)) ? 'ok' : 'warn', `/${skill} skill`, (await exists(file)) ? 'found' : 'missing; the built-in version will be used');
  }
  return rows;
}

export function printDoctor(rows, out = process.stdout) {
  const icon = { ok: '✓', warn: '!', fail: '✗' };
  const width = Math.max(...rows.map((row) => row.label.length));
  for (const row of rows) out.write(`${icon[row.status]} ${row.label.padEnd(width)}  ${row.detail}\n`);
  const failed = rows.filter((row) => row.status === 'fail').length;
  out.write(failed ? `\n${failed} problem(s) to fix before using the copilot.\n` : '\nReady.\n');
}
