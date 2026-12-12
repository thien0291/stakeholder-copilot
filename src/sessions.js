import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { encodeProjectDir } from './projects.js';

const SKIP = /^<(command-|local-command|system-reminder|bash-|task-notification)/;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

/** The readable conversation of one Claude Code session: your prompts and Claude's replies, no tool output. */
async function readSession(file, maxChars) {
  let title = '';
  const turns = [];
  const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"type":"custom-title"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === 'custom-title') {
      if (typeof entry.customTitle === 'string') title = entry.customTitle;
      continue;
    }
    if ((entry.type !== 'user' && entry.type !== 'assistant') || entry.isSidechain || entry.isMeta) continue;
    const text = textOf(entry.message?.content).trim();
    if (!text || SKIP.test(text)) continue;
    turns.push(`${entry.type === 'user' ? 'ME' : 'CLAUDE'}: ${text.replace(/\n{3,}/g, '\n\n').slice(0, 1500)}`);
  }
  const kept = [];
  let size = 0;
  for (let i = turns.length - 1; i >= 0 && size < maxChars; i -= 1) {
    kept.unshift(turns[i]);
    size += turns[i].length;
  }
  return { title, text: kept.join('\n\n') };
}

/**
 * Text excerpts of the most recent Claude Code sessions for a project (newest first, the latest part
 * of each), from ~/.claude/projects/<encoded path>/*.jsonl.
 */
export async function extractSessionNotes(projectPath, { home = os.homedir(), maxSessions = 10, maxChars = 150_000 } = {}) {
  const dir = path.join(home, '.claude', 'projects', encodeProjectDir(projectPath));
  let names;
  try {
    names = (await fsp.readdir(dir)).filter((name) => name.endsWith('.jsonl'));
  } catch {
    return { sessions: 0, text: '' };
  }
  const files = [];
  for (const name of names) {
    try {
      files.push({ file: path.join(dir, name), mtime: (await fsp.stat(path.join(dir, name))).mtimeMs });
    } catch {
      // vanished
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const picked = files.slice(0, maxSessions);
  const budget = Math.floor(maxChars / Math.max(1, picked.length));
  const parts = [];
  for (const { file, mtime } of picked) {
    const session = await readSession(file, budget);
    if (!session.text) continue;
    parts.push(`### Session of ${new Date(mtime).toISOString().slice(0, 10)}${session.title ? `: ${session.title}` : ''}\n${session.text}`);
  }
  return { sessions: parts.length, text: parts.join('\n\n') };
}

export const DIGEST_INSTRUCTIONS = `# Build the project brief

A live meeting assistant will read this brief in seconds while I'm answering questions in a meeting.
Read the connected project (start with CLAUDE.md and README files, then the most relevant documents;
prefer the newest version when a document has several) and the excerpts of my recent Claude Code
conversations below.

Write the brief to the file named in this request: Markdown, at most about 1,500 words, with:
1. **What it is:** two or three lines: the project, the client(s), the current stage.
2. **Key facts and numbers** people ask about (dates, scope, prices, sizes, performance, commitments),
   each with its source file.
3. **People and organisations** involved and what each cares about.
4. **Decisions made**, and **open issues and risks**.
5. **Glossary:** names, places and abbreviations. Give Vietnamese names both with and without accents.
6. **Where to look:** the 10 most useful files, one line each.

Rules: never invent anything; mark unsure items "(unconfirmed)". Don't change any file in the
project. Write in the language the project mostly uses. When you're done, reply with one line saying
what you wrote.`;
