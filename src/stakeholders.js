import fs from 'node:fs/promises';
import path from 'node:path';

const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Parse the small YAML subset used in profiles:
 * `key: value`, `key: [a, b]`, `key:` followed by `- item` lines, quotes and ` # comments`.
 */
export function parseFrontMatter(text) {
  const source = String(text ?? '');
  const match = FRONT_MATTER.exec(source);
  if (!match) return { data: {}, body: source };
  const data = {};
  let listKey = null;
  for (const raw of match[1].split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const item = /^-\s+(.*)$/.exec(line);
    if (item && listKey) {
      data[listKey].push(parseScalar(stripComment(item[1])));
      continue;
    }
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key, rawValue] = pair;
    const value = stripComment(rawValue);
    if (value === '') {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = parseScalar(value);
      listKey = null;
    }
  }
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) data[key] = value.filter((entry) => entry !== '');
  }
  return { data, body: source.slice(match[0].length) };
}

function stripComment(value) {
  const v = value.trim();
  if (v.startsWith('"') || v.startsWith("'")) return v;
  if (v.startsWith('#')) return '';
  return v.replace(/\s+#.*$/, '').trim();
}

function parseScalar(value) {
  const v = value.trim();
  const quoted = v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'"));
  if (quoted) return v.slice(1, -1);
  if (v.startsWith('[') && v.endsWith(']')) {
    return v
      .slice(1, -1)
      .split(',')
      .map((part) => parseScalar(part))
      .filter((part) => part !== '');
  }
  return v;
}

/** Split a Markdown body into `## Heading` sections (keys are lower-case headings). */
export function parseSections(body) {
  const sections = {};
  let current = null;
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      current = heading[1].trim().toLowerCase();
      sections[current] = [];
    } else if (current) {
      sections[current].push(line);
    }
  }
  return Object.fromEntries(Object.entries(sections).map(([key, lines]) => [key, lines.join('\n').trim()]));
}

/** First `max` non-empty bullet points of a section. */
export function bullets(text, max = 3) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
    if (match) out.push(match[1]);
    if (out.length >= max) break;
  }
  return out;
}

const asText = (value) => (Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value.trim() : '');
const asList = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.split(',').map((part) => part.trim()).filter(Boolean);
  return [];
};

/** Build the card data for one profile file. */
export function toProfile(fileName, text) {
  const { data, body } = parseFrontMatter(text);
  const sections = parseSections(body);
  const id = fileName.replace(/\.md$/i, '');
  return {
    id,
    file: `stakeholders/${fileName}`,
    name: asText(data.name) || id,
    role: asText(data.role),
    caresAbout: asList(data.cares_about),
    measuredOn: asText(data.measured_on),
    detailLevel: asText(data.detail_level),
    preferredFormat: asText(data.preferred_format),
    influence: asText(data.influence),
    interest: asText(data.interest),
    stance: asText(data.stance) || 'unknown',
    usuallyAsks: bullets(sections['what they usually ask'], 2),
    openConcerns: bullets(sections['open concerns']),
    howToAnswer: bullets(sections['how to answer them']),
  };
}

/** Load every `stakeholders/*.md` except templates (`_*.md`) and READMEs. */
export async function loadStakeholders(workspace) {
  const dir = path.join(workspace, 'stakeholders');
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const files = names
    .filter((name) => /\.md$/i.test(name) && !name.startsWith('_') && !name.startsWith('.') && name.toLowerCase() !== 'readme.md')
    .sort();
  return Promise.all(files.map(async (name) => toProfile(name, await fs.readFile(path.join(dir, name), 'utf8'))));
}

export function normalize(value) {
  return String(value ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Find a person by file id, full name, or first name (case and accent insensitive). */
export function findStakeholder(people, who) {
  const key = normalize(who);
  if (!key) return null;
  return (
    people.find((person) => normalize(person.id) === key || normalize(person.name) === key) ??
    people.find((person) => normalize(person.name).split(' ')[0] === key) ??
    null
  );
}
