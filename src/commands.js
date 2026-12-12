import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, isValidModel } from './config.js';
import { loadStakeholders, findStakeholder } from './stakeholders.js';
import { readTail } from './transcript.js';
import { readSkill, readFactsInline } from './workspace.js';
import { buildAskInput, buildTaskInput, today } from './prompts.js';
import { runClaude, askArgs, taskArgs } from './claude.js';
import { friendlyError } from './errors.js';

const MAX_INPUT_BYTES = 2_000_000;

function pickModel(override, fallback) {
  const model = override || fallback;
  if (!isValidModel(model)) throw new Error(`Invalid model name: ${model}`);
  return model;
}

/** `stakeholder-copilot ask "question"`: one answer card in the terminal. */
export async function cmdAsk({ workspace, question = '', who = '', useTranscript = true, model }) {
  const config = await loadConfig(workspace);
  const chosen = pickModel(model, config.models.ask);
  const people = await loadStakeholders(workspace);
  const person = who ? findStakeholder(people, who) : null;
  if (who && !person) process.stderr.write(`(no profile found for "${who}"; answering without one)\n`);
  const tail = useTranscript
    ? await readTail(path.resolve(workspace, config.transcriptFile), config.askTranscriptLines)
    : { lines: [] };
  if (!question.trim() && tail.lines.length === 0) {
    throw new Error('Give a question, for example: stakeholder-copilot ask "will it fit the budget?" --who tom');
  }
  const [skill, facts] = await Promise.all([readSkill(workspace, 'ask'), readFactsInline(workspace)]);
  const input = buildAskInput({ skill, facts, question, who, person, transcriptLines: tail.lines, me: config.me, today: today() });
  return streamToTerminal({ workspace, args: askArgs(chosen), input, timeoutMs: 180_000, label: `ask · ${chosen}` });
}

/** `stakeholder-copilot prep|debrief <file or text>` */
export async function cmdTask(kind, { workspace, parts = [], model }) {
  const config = await loadConfig(workspace);
  const chosen = pickModel(model, config.models[kind]);
  const given = await readInput(parts, workspace);
  if (!given) {
    throw new Error(
      kind === 'prep'
        ? 'Tell me about the meeting, for example: stakeholder-copilot prep "Atlas check-in with Maya, Tom and Priya: budget and launch date" (or give a file)'
        : 'Give the transcript file, for example: stakeholder-copilot debrief transcripts/2026-12-12-atlas.txt',
    );
  }
  const skill = await readSkill(workspace, kind);
  const input = buildTaskInput({ kind, skill, today: today(), me: config.me, userInput: given.text, source: given.source });
  return streamToTerminal({ workspace, args: taskArgs(chosen), input, timeoutMs: 20 * 60_000, label: `${kind} · ${chosen}` });
}

/** A single argument that names an existing file → its content; otherwise the words as text. */
async function readInput(parts, workspace) {
  const raw = parts.join(' ').trim();
  if (!raw) return null;
  for (const candidate of [path.resolve(raw), path.resolve(workspace, raw)]) {
    let stat;
    try {
      stat = await fs.stat(candidate);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_INPUT_BYTES) throw new Error(`${raw} is larger than 2 MB.`);
    const relative = path.relative(workspace, candidate);
    return { text: await fs.readFile(candidate, 'utf8'), source: relative.startsWith('..') ? candidate : relative };
  }
  return { text: raw, source: null };
}

async function streamToTerminal({ workspace, args, input, timeoutMs, label }) {
  const out = process.stdout;
  const err = process.stderr;
  const dim = (text) => (err.isTTY ? `\x1b[2m${text}\x1b[22m` : text);
  err.write(dim(`› ${label}, running Claude Code in ${workspace}\n`));
  const started = Date.now();
  let printed = false;
  let lineOpen = false;
  let outcome;
  try {
    outcome = await runClaude({
      cwd: workspace,
      args,
      input,
      timeoutMs,
      onEvent: (event) => {
        if (event.type === 'text') {
          out.write(event.text);
          printed = true;
          lineOpen = !event.text.endsWith('\n');
        } else if (event.type === 'turn' && lineOpen) {
          out.write('\n');
          lineOpen = false;
        } else if (event.type === 'tool') {
          if (lineOpen) {
            out.write('\n');
            lineOpen = false;
          }
          err.write(dim(`  · ${event.name}${event.detail ? ` ${event.detail}` : ''}\n`));
        }
      },
    });
  } catch (error) {
    throw new Error(friendlyError(error.message));
  }
  const { result } = outcome;
  if (!result?.ok) throw new Error(friendlyError(result?.text || 'Claude did not return an answer.'));
  if (!printed && result.text) out.write(result.text);
  if (lineOpen || !printed) out.write('\n');
  err.write(dim(`› done in ${((Date.now() - started) / 1000).toFixed(1)} s\n`));
  return result;
}
