import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontMatter } from './stakeholders.js';

export const TEMPLATE_DIR = fileURLToPath(new URL('../template/', import.meta.url));
export const DEMO_DIR = fileURLToPath(new URL('../examples/demo-workspace/', import.meta.url));

// Stored under another name in this repo so it doesn't apply to the repo itself.
const RENAMES = { gitignore: '.gitignore' };
const FACTS_INLINE_LIMIT = 12_000;

/** Copy the template (and optional demo data) into `target`. Never overwrites existing files. */
export async function initWorkspace(target, { demo = false } = {}) {
  const dir = path.resolve(target);
  const created = [];
  const skipped = [];
  await fs.mkdir(dir, { recursive: true });
  if (demo) await copyTree(DEMO_DIR, dir, '', created, skipped); // demo first, so its files win
  const fromDemo = new Set(created);
  const templateSkipped = [];
  await copyTree(TEMPLATE_DIR, dir, '', created, templateSkipped);
  // A template file replaced by its demo version was not "existing", so don't report it.
  skipped.push(...templateSkipped.filter((file) => !fromDemo.has(file)));
  return { dir, created, skipped };
}

async function copyTree(srcRoot, destRoot, rel, created, skipped) {
  const entries = await fs.readdir(path.join(srcRoot, rel), { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue;
    const srcRel = path.join(rel, entry.name);
    if (entry.isDirectory()) {
      await fs.mkdir(path.join(destRoot, srcRel), { recursive: true });
      await copyTree(srcRoot, destRoot, srcRel, created, skipped);
    } else if (entry.isFile()) {
      const destRel = path.join(rel, RENAMES[entry.name] ?? entry.name);
      try {
        await fs.copyFile(path.join(srcRoot, srcRel), path.join(destRoot, destRel), constants.COPYFILE_EXCL);
        created.push(destRel);
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        skipped.push(destRel);
      }
    }
  }
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function isWorkspace(dir) {
  return (await exists(path.join(dir, 'copilot.config.json'))) || (await exists(path.join(dir, 'stakeholders')));
}

/** --workspace flag → $STAKEHOLDER_COPILOT_WORKSPACE → current folder. */
export async function resolveWorkspace(flag, env = process.env) {
  const dir = path.resolve(flag || env.STAKEHOLDER_COPILOT_WORKSPACE || process.cwd());
  if (!(await isWorkspace(dir))) {
    throw new Error(
      `${dir} doesn't look like a workspace (no copilot.config.json or stakeholders/ folder).\n` +
        'Create one with: stakeholder-copilot init my-meetings   (add --demo for fictional sample data)',
    );
  }
  return dir;
}

/** The workspace's own copy of a skill (users may edit it), else the built-in template. */
export async function readSkill(workspace, name) {
  const own = path.join(workspace, '.claude', 'skills', name, 'SKILL.md');
  const builtIn = path.join(TEMPLATE_DIR, '.claude', 'skills', name, 'SKILL.md');
  let text;
  try {
    text = await fs.readFile(own, 'utf8');
  } catch {
    text = await fs.readFile(builtIn, 'utf8');
  }
  return parseFrontMatter(text).body.trim();
}

/** facts.md content if it is short enough to send with every live question; otherwise ''. */
export async function readFactsInline(workspace) {
  try {
    const text = await fs.readFile(path.join(workspace, 'facts.md'), 'utf8');
    return text.length <= FACTS_INLINE_LIMIT ? text : '';
  } catch {
    return '';
  }
}
