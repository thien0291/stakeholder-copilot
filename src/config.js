import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_CONFIG = Object.freeze({
  me: 'Me',
  transcriptFile: 'transcripts/live.txt',
  askTranscriptLines: 20,
  models: Object.freeze({ ask: 'haiku', prep: 'opus', debrief: 'opus' }),
});

const MODEL_NAME = /^[A-Za-z0-9._[\]-]{1,64}$/;

export function isValidModel(name) {
  return typeof name === 'string' && MODEL_NAME.test(name);
}

/** Read `copilot.config.json` from the workspace; missing file → defaults. */
export async function loadConfig(workspace) {
  const file = path.join(workspace, 'copilot.config.json');
  let raw = {};
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`Could not read copilot.config.json: ${err.message}`);
  }
  return normalizeConfig(raw);
}

/** Keep only known, valid values; fall back to defaults for the rest. */
export function normalizeConfig(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const models = { ...DEFAULT_CONFIG.models };
  for (const key of Object.keys(models)) {
    if (isValidModel(input.models?.[key])) models[key] = input.models[key];
  }
  const lines = Number(input.askTranscriptLines);
  const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
  return {
    me: text(input.me, DEFAULT_CONFIG.me),
    transcriptFile: text(input.transcriptFile, DEFAULT_CONFIG.transcriptFile),
    askTranscriptLines: Number.isInteger(lines) && lines >= 0 && lines <= 200 ? lines : DEFAULT_CONFIG.askTranscriptLines,
    models,
  };
}
