import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initWorkspace, isWorkspace, resolveWorkspace, readSkill, readFactsInline } from '../src/workspace.js';
import { loadStakeholders } from '../src/stakeholders.js';
import { normalizeConfig, loadConfig, isValidModel } from '../src/config.js';

const tempDir = (prefix) => fs.mkdtemp(path.join(os.tmpdir(), prefix));

test('init copies the template, renames gitignore, and never overwrites', async () => {
  const dir = await tempDir('skc-init-');
  const first = await initWorkspace(dir);
  assert.ok(first.created.includes('CLAUDE.md'));
  assert.ok(first.created.includes('.gitignore'));
  assert.ok(!first.created.includes('gitignore'));
  assert.ok(first.created.includes(path.join('.claude', 'skills', 'ask', 'SKILL.md')));
  assert.ok(first.created.includes(path.join('stakeholders', '_template.md')));
  assert.equal(first.skipped.length, 0);

  await fs.writeFile(path.join(dir, 'facts.md'), 'my own facts');
  const second = await initWorkspace(dir);
  assert.equal(second.created.length, 0);
  assert.equal(await fs.readFile(path.join(dir, 'facts.md'), 'utf8'), 'my own facts');
  assert.ok(await isWorkspace(dir));
  assert.deepEqual(await loadStakeholders(dir), [], 'the _template.md profile is not a person');
});

test('init --demo adds fictional data that wins over the template', async () => {
  const dir = await tempDir('skc-demo-');
  const { skipped } = await initWorkspace(dir, { demo: true });
  assert.deepEqual(skipped, [], 'template files replaced by demo files are not "existing" files');
  assert.match(await fs.readFile(path.join(dir, 'facts.md'), 'utf8'), /Project Atlas/);
  assert.equal((await loadStakeholders(dir)).length, 3);
  await fs.access(path.join(dir, 'stakeholders', '_template.md'));
  await fs.access(path.join(dir, 'transcripts', 'live.txt'));
  assert.match(await readFactsInline(dir), /\$50,000/);
});

test('resolveWorkspace explains how to create one', async () => {
  const dir = await tempDir('skc-empty-');
  await assert.rejects(resolveWorkspace(dir, {}), /stakeholder-copilot init/);
  await fs.mkdir(path.join(dir, 'stakeholders'));
  assert.equal(await resolveWorkspace(dir, {}), dir);
});

test('readSkill strips front matter and falls back to the built-in skill', async () => {
  const dir = await tempDir('skc-skill-');
  const builtIn = await readSkill(dir, 'ask');
  assert.match(builtIn, /^# Answer card/);
  assert.ok(!builtIn.includes('description:'));

  await fs.mkdir(path.join(dir, '.claude', 'skills', 'ask'), { recursive: true });
  await fs.writeFile(path.join(dir, '.claude', 'skills', 'ask', 'SKILL.md'), '---\nname: ask\n---\n# My own answer rules\n');
  assert.equal(await readSkill(dir, 'ask'), '# My own answer rules');
});

test('config: invalid or missing values fall back to defaults', async () => {
  const config = normalizeConfig({ me: '  Alex ', models: { ask: 'sonnet', prep: 'rm -rf /' }, askTranscriptLines: 999 });
  assert.equal(config.me, 'Alex');
  assert.equal(config.models.ask, 'sonnet');
  assert.equal(config.models.prep, 'opus');
  assert.equal(config.models.debrief, 'opus');
  assert.equal(config.askTranscriptLines, 20);
  assert.equal(config.transcriptFile, 'transcripts/live.txt');
  assert.ok(isValidModel('claude-haiku-5-5'));
  assert.ok(!isValidModel('haiku; rm'));

  const dir = await tempDir('skc-config-');
  assert.deepEqual(await loadConfig(dir), normalizeConfig({}));
  await fs.writeFile(path.join(dir, 'copilot.config.json'), '{ not json');
  await assert.rejects(loadConfig(dir), /copilot\.config\.json/);
});
