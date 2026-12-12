import fs from 'node:fs/promises';
import path from 'node:path';

const LINE = /^\s*(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*)?(?:([^:[\]\n]{1,48}?):\s+)?(.*)$/;
const STAMPED = /^\[\d{1,2}:\d{2}(?::\d{2})?\]/;

/** `[10:03:05] Tom Okafor: text` → { time, speaker, text }. Time and speaker are optional. */
export function parseLine(line) {
  const match = LINE.exec(String(line ?? ''));
  return {
    time: match?.[1] ?? null,
    speaker: match?.[2]?.trim() || null,
    text: (match?.[3] ?? String(line ?? '')).trim(),
  };
}

/** Last `maxLines` non-empty lines of the transcript file. A missing file is not an error. */
export async function readTail(file, maxLines = 12) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { exists: false, lines: [], total: 0 };
    throw err;
  }
  const all = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  return { exists: true, lines: maxLines > 0 ? all.slice(-maxLines) : [], total: all.length };
}

/** Turn pasted text into transcript lines, adding a timestamp (and speaker) where missing. */
export function formatLines(text, { speaker = '', now = new Date() } = {}) {
  const stamp = now.toTimeString().slice(0, 8);
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (STAMPED.test(line)) return line;
      return speaker ? `[${stamp}] ${speaker}: ${line}` : `[${stamp}] ${line}`;
    });
}

/** Append lines to the transcript, creating the folder and file if needed. Returns lines added. */
export async function appendTranscript(file, text, options = {}) {
  const lines = formatLines(text, options);
  if (!lines.length) return 0;
  await fs.mkdir(path.dirname(file), { recursive: true });
  let prefix = '';
  try {
    const handle = await fs.open(file, 'r');
    try {
      const { size } = await handle.stat();
      if (size > 0) {
        const last = Buffer.alloc(1);
        await handle.read(last, 0, 1, size - 1);
        if (last.toString('utf8') !== '\n') prefix = '\n';
      }
    } finally {
      await handle.close();
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  await fs.appendFile(file, `${prefix}${lines.join('\n')}\n`, 'utf8');
  return lines.length;
}
