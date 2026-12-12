import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Claude Code stores each project's sessions in ~/.claude/projects/<path with non-alphanumerics as "-">. */
export const encodeProjectDir = (projectPath) => projectPath.replace(/[^A-Za-z0-9]/g, '-');

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * The Claude Code projects on this machine, most recently used first.
 * Source: the `projects` map in ~/.claude.json (keys are absolute paths). Worktrees, the home
 * folder itself and folders that no longer exist are skipped.
 */
export async function listClaudeProjects({ home = os.homedir(), limit = 80 } = {}) {
  let paths = [];
  try {
    const config = JSON.parse(await fs.readFile(path.join(home, '.claude.json'), 'utf8'));
    paths = Object.keys(config?.projects ?? {});
  } catch {
    paths = [];
  }
  const seen = new Set();
  const projects = [];
  for (const projectPath of paths) {
    if (!path.isAbsolute(projectPath) || seen.has(projectPath)) continue;
    seen.add(projectPath);
    if (projectPath === home || projectPath === path.parse(projectPath).root) continue;
    if (projectPath.includes(`${path.sep}.claude${path.sep}worktrees${path.sep}`)) continue;
    if (projectPath.includes(`${path.sep}scratch-workspaces${path.sep}`)) continue; // the Claude app's temporary session folders
    let stat;
    try {
      stat = await fs.stat(projectPath);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    let lastUsed = 0;
    try {
      lastUsed = (await fs.stat(path.join(home, '.claude', 'projects', encodeProjectDir(projectPath)))).mtimeMs;
    } catch {
      lastUsed = 0;
    }
    projects.push({
      path: projectPath,
      display: projectPath.startsWith(home + path.sep) ? `~${projectPath.slice(home.length)}` : projectPath,
      name: path.basename(projectPath),
      lastUsed,
      hasClaudeMd: await exists(path.join(projectPath, 'CLAUDE.md')),
    });
  }
  projects.sort((a, b) => b.lastUsed - a.lastUsed || a.name.localeCompare(b.name));
  return projects.slice(0, limit);
}

/** Validate a folder the user wants to connect. Accepts ~ for the home folder. */
export async function checkProjectPath(input, { home = os.homedir() } = {}) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw;
  const absolute = path.resolve(expanded);
  let stat;
  try {
    stat = await fs.stat(absolute);
  } catch {
    throw new Error(`Folder not found: ${absolute}`);
  }
  if (!stat.isDirectory()) throw new Error(`Not a folder: ${absolute}`);
  return { path: absolute, name: path.basename(absolute), hasClaudeMd: await exists(path.join(absolute, 'CLAUDE.md')) };
}
