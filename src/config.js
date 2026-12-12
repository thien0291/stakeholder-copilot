import fs from 'node:fs/promises';
import path from 'node:path';

export const MODEL_CHOICES = ['haiku', 'sonnet', 'opus', 'fable'];
// fast: Haiku 4.5 with thinking off (first words in ~2 s, simpler answers)
// balanced: the live model at low effort · thorough: the live model at its default effort
export const SPEEDS = ['fast', 'balanced', 'thorough'];

export const DEFAULT_CONFIG = Object.freeze({
  me: 'Me',
  // Labels meeting apps use for your own captions ("You" in Meet, "Bạn" in Vietnamese Meet).
  meAliases: Object.freeze(['You', 'Bạn']),
  transcriptFile: 'transcripts/live.txt',
  askTranscriptLines: 20,
  project: '',
  autoAnswer: false,
  liveInsights: true,
  insightsEverySeconds: 75,
  speed: 'balanced',
  fastModel: 'claude-haiku-4-5',
  models: Object.freeze({ ask: 'haiku', insights: 'haiku', prep: 'opus', debrief: 'opus', digest: 'sonnet' }),
});

const MODEL_NAME = /^[A-Za-z0-9._[\]-]{1,64}$/;

export function isValidModel(name) {
  return typeof name === 'string' && MODEL_NAME.test(name);
}

const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
const int = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Keep only known, valid values; fall back to defaults for the rest. */
export function normalizeConfig(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const models = { ...DEFAULT_CONFIG.models };
  for (const key of Object.keys(models)) {
    if (isValidModel(input.models?.[key])) models[key] = input.models[key];
  }
  const aliases = Array.isArray(input.meAliases)
    ? input.meAliases.filter((alias) => typeof alias === 'string' && alias.trim()).map((alias) => alias.trim().slice(0, 60)).slice(0, 12)
    : [...DEFAULT_CONFIG.meAliases];
  return {
    me: text(input.me, DEFAULT_CONFIG.me),
    meAliases: aliases,
    transcriptFile: text(input.transcriptFile, DEFAULT_CONFIG.transcriptFile),
    askTranscriptLines: int(input.askTranscriptLines, 0, 200, DEFAULT_CONFIG.askTranscriptLines),
    project: typeof input.project === 'string' ? input.project.trim() : '',
    autoAnswer: input.autoAnswer === true,
    liveInsights: input.liveInsights !== false,
    insightsEverySeconds: int(input.insightsEverySeconds, 30, 900, DEFAULT_CONFIG.insightsEverySeconds),
    speed: SPEEDS.includes(input.speed) ? input.speed : DEFAULT_CONFIG.speed,
    fastModel: isValidModel(input.fastModel) ? input.fastModel : DEFAULT_CONFIG.fastModel,
    models,
  };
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

/** Merge a patch into `copilot.config.json` and write the normalized result. */
export async function saveConfig(workspace, patch = {}) {
  const file = path.join(workspace, 'copilot.config.json');
  let raw = {};
  try {
    raw = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`Could not read copilot.config.json: ${err.message}`);
  }
  const next = normalizeConfig({ ...raw, ...patch, models: { ...(raw.models ?? {}), ...(patch.models ?? {}) } });
  await fs.writeFile(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}
