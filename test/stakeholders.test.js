import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseFrontMatter, parseSections, bullets, loadStakeholders, findStakeholder, toProfile } from '../src/stakeholders.js';

const DEMO = fileURLToPath(new URL('../examples/demo-workspace/', import.meta.url));

test('front matter: scalars, inline lists, block lists, quotes and comments', () => {
  const { data, body } = parseFrontMatter(
    [
      '---',
      'name: Maya Chen',
      'cares_about: [date, cost, risk]',
      'detail_level: headline   # headline | summary | deep',
      'quote: "Issue #42"',
      'tags:',
      '  - one',
      '  - two',
      'empty:',
      '---',
      '',
      '## Context',
      '- hello',
    ].join('\n'),
  );
  assert.equal(data.name, 'Maya Chen');
  assert.deepEqual(data.cares_about, ['date', 'cost', 'risk']);
  assert.equal(data.detail_level, 'headline');
  assert.equal(data.quote, 'Issue #42');
  assert.deepEqual(data.tags, ['one', 'two']);
  assert.deepEqual(data.empty, []);
  assert.match(body, /^\n## Context/);
});

test('text without front matter is all body', () => {
  const { data, body } = parseFrontMatter('# Just notes\n');
  assert.deepEqual(data, {});
  assert.equal(body, '# Just notes\n');
});

test('sections and bullets skip empty bullets and comments', () => {
  const sections = parseSections('## How to answer them\n- Lead with the date\n- \n* Skip detail\n\n## History\n<!-- note -->\n- 2026-12-05: asked about dates');
  assert.deepEqual(bullets(sections['how to answer them']), ['Lead with the date', 'Skip detail']);
  assert.deepEqual(bullets(sections.history), ['2026-12-05: asked about dates']);
  assert.deepEqual(bullets('- a\n- b\n- c\n- d', 2), ['a', 'b']);
});

test('loads the demo stakeholders as cards', async () => {
  const people = await loadStakeholders(DEMO);
  assert.deepEqual(people.map((person) => person.id), ['maya-chen', 'priya-nair', 'tom-okafor']);
  const tom = people.find((person) => person.id === 'tom-okafor');
  assert.equal(tom.name, 'Tom Okafor');
  assert.equal(tom.role, 'Finance lead');
  assert.equal(tom.stance, 'skeptical');
  assert.equal(tom.file, 'stakeholders/tom-okafor.md');
  assert.deepEqual(tom.caresAbout, ['budget', 'cost variance', 'licences']);
  assert.match(tom.howToAnswer[0], /^Give the forecast/);
  assert.equal(tom.openConcerns.length, 2);
});

test('a missing stakeholders folder means no people', async () => {
  assert.deepEqual(await loadStakeholders('/definitely/not/a/workspace'), []);
});

test('finds people by id, full name or first name, ignoring case and accents', () => {
  const people = [
    toProfile('nguyen-van-an.md', '---\nname: Nguyễn Văn An\n---\n'),
    toProfile('tom-okafor.md', '---\nname: Tom Okafor\n---\n'),
  ];
  assert.equal(findStakeholder(people, 'tom')?.id, 'tom-okafor');
  assert.equal(findStakeholder(people, 'TOM OKAFOR')?.id, 'tom-okafor');
  assert.equal(findStakeholder(people, 'tom-okafor')?.id, 'tom-okafor');
  assert.equal(findStakeholder(people, 'nguyen van an')?.id, 'nguyen-van-an');
  assert.equal(findStakeholder(people, 'nobody'), null);
  assert.equal(findStakeholder(people, ''), null);
});

test('a profile without a stance is "unknown"', () => {
  assert.equal(toProfile('x.md', '---\nname: X\n---\n').stance, 'unknown');
});
