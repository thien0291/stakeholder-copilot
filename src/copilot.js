import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, saveConfig } from './config.js';
import { loadStakeholders, findStakeholder, normalize, toProfile } from './stakeholders.js';
import { readTail, parseLine } from './transcript.js';
import { readSkill, readFactsInline, TEMPLATE_DIR } from './workspace.js';
import { buildAskInput, buildTaskInput, today } from './prompts.js';
import { runClaude, askArgs, quickArgs, taskArgs, insightsArgs, checkClaude, checkAuth } from './claude.js';
import { notInNotes } from '../ui/card.js';
import { LiveMeeting, looksLikeQuestion, slugify } from './live.js';
import { listClaudeProjects, checkProjectPath } from './projects.js';
import { INSIGHTS_SYSTEM_PROMPT, buildInsightsInput, parseInsights } from './insights.js';
import { extractSessionNotes, DIGEST_INSTRUCTIONS } from './sessions.js';

const BRIEF_INLINE_LIMIT = 24_000;
import { HttpError, friendlyError } from './errors.js';

const AUTO_ANSWER_COOLDOWN_MS = 20_000;
const WRAP_UP_WORDS = 75; // about 25-30 seconds of talking without a break
const TICK_MS = 5_000;
const SKIP_DIRS = new Set(['transcripts', '.claude', '.git', 'node_modules']);
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

async function snapshotFiles(root, rel = '', out = new Map()) {
  let entries;
  try {
    entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await snapshotFiles(root, childRel, out);
    } else if (entry.isFile()) {
      try {
        out.set(childRel, (await fs.stat(path.join(root, childRel))).mtimeMs);
      } catch {
        // vanished between readdir and stat
      }
    }
  }
  return out;
}

async function changedFiles(root, before) {
  const after = await snapshotFiles(root);
  return [...after].filter(([file, mtime]) => !before.has(file) || mtime > before.get(file)).map(([file]) => file).sort();
}

function formatNotes(insights) {
  const lines = [];
  if (insights.summary) lines.push(`- Summary: ${insights.summary}`);
  for (const person of insights.people) {
    let line = `- ${person.name}: ${person.focus || 'no clear focus'}`;
    if (person.signal !== 'unknown') line += ` (${person.signal})`;
    if (person.evidence) line += `; said "${person.evidence}"`;
    if (person.openQuestion) line += `; still waiting on: ${person.openQuestion}`;
    lines.push(line);
  }
  if (insights.coach) lines.push(`- Coach tip shown live: ${insights.coach}`);
  return lines.join('\n');
}

/**
 * Everything the cue card can do, independent of HTTP: the live meeting, answer cards (typed or
 * automatic), the live read of the room, prep, debrief, people, settings and the connected project.
 * Emits 'broadcast' (event, data) for the cue card's live event stream.
 */
export class Copilot extends EventEmitter {
  constructor({ workspace }) {
    super();
    this.workspace = path.resolve(workspace);
    this.cfg = null;
    this.live = null;
    this.currentAsk = null;
    this.currentTask = null;
    this.insightsRunning = false;
    this.insightsAt = 0;
    this.insightsMark = 0;
    this.lastAutoAt = 0;
    this.claudeStatus = null;
    this.timer = null;
  }

  async init() {
    this.cfg = await loadConfig(this.workspace);
    this.live = new LiveMeeting({
      workspace: this.workspace,
      transcriptFile: this.cfg.transcriptFile,
      resolveSpeaker: (raw) => this.resolveSpeaker(raw),
    });
    await this.live.load();
    this.insightsMark = this.live.lines.length;
    this.live.on('transcript', (data) => {
      this.broadcast('transcript', { ...data, talk: this.live.talkSummary() });
      this.onNewLines(data.lines);
      this.checkWrapUp();
    });
    this.live.on('meeting', (data) => {
      this.insightsMark = 0;
      this.insightsAt = 0;
      this.nudged = false;
      this.broadcast('meeting', { ...data, status: this.live.status() });
    });
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, TICK_MS);
    this.timer.unref?.();
    this.refreshClaudeStatus().catch(() => {});
    return this;
  }

  close() {
    clearInterval(this.timer);
    this.currentAsk?.abort();
    this.currentTask?.abort();
  }

  broadcast(event, data) {
    this.emit('broadcast', event, data);
  }

  /** Map caption speaker labels ("You", your display name) to your configured name. */
  resolveSpeaker(raw) {
    const name = String(raw ?? '').trim() || 'Unknown';
    const cfg = this.cfg;
    const names = [cfg?.me, ...(cfg?.meAliases ?? []), this.live?.extension?.selfName].filter(Boolean);
    const key = normalize(name);
    const me = Boolean(key) && names.some((candidate) => normalize(candidate) === key);
    return { name: me ? cfg.me : name, me };
  }

  async tick() {
    try {
      this.cfg = await loadConfig(this.workspace);
    } catch {
      // keep the last good config while the file is being edited
    }
    this.broadcast('status', this.live.status());
    const due = Date.now() - this.insightsAt >= this.cfg.insightsEverySeconds * 1000;
    if (this.cfg.liveInsights && due && !this.insightsRunning && this.live.lines.length - this.insightsMark >= 3) {
      await this.runInsights().catch(() => {});
    }
  }

  /** Nudge me to land the point when I've been talking too long; clear it when someone else speaks. */
  checkWrapUp() {
    const run = this.live.currentRun();
    if (run >= WRAP_UP_WORDS && !this.nudged) {
      this.nudged = true;
      this.broadcast('nudge', { kind: 'wrap-up', words: run });
    } else if (run < WRAP_UP_WORDS && this.nudged) {
      this.nudged = false;
      this.broadcast('nudge', { kind: 'clear', words: run });
    }
  }

  onNewLines(lines) {
    if (!this.cfg?.autoAnswer || !lines.length) return;
    const question = [...lines].reverse().find((line) => !line.me && looksLikeQuestion(line.text));
    if (!question) return;
    const now = Date.now();
    if (this.currentAsk || now - this.lastAutoAt < AUTO_ANSWER_COOLDOWN_MS) return;
    this.lastAutoAt = now;
    const emit = (event, data) => this.broadcast(`ask-${event}`, { ...data, trigger: 'auto' });
    this.planAsk({ question: question.text, heard: true, who: question.speaker, trigger: 'auto' })
      .then((plan) => this.runAsk(plan, emit))
      .catch((err) => emit('error', { message: friendlyError(err.message) }));
  }

  async project() {
    if (!this.cfg?.project) return null;
    try {
      return await checkProjectPath(this.cfg.project);
    } catch {
      return null;
    }
  }

  /** Claude Code skips CLAUDE.md in --add-dir folders unless this is set; we want the project's context. */
  claudeEnv(project) {
    return project ? { ...process.env, CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } : process.env;
  }

  /** Where the brief of a project lives in the workspace: projects/<project name>.md */
  briefPath(project) {
    return path.join(this.workspace, 'projects', `${slugify(project.name)}.md`);
  }

  async briefInfo(project) {
    if (!project) return null;
    try {
      const stat = await fs.stat(this.briefPath(project));
      return { file: path.relative(this.workspace, this.briefPath(project)), updatedAt: stat.mtimeMs, size: stat.size };
    } catch {
      return null;
    }
  }

  async projectBrief(project) {
    if (!project) return '';
    try {
      return (await fs.readFile(this.briefPath(project), 'utf8')).slice(0, BRIEF_INLINE_LIMIT);
    } catch {
      return '';
    }
  }

  /** The newest prep brief from the last 36 hours, so live answers can reuse prepared answers. */
  async recentPrepBrief() {
    const dir = path.join(this.workspace, 'meetings');
    let names = [];
    try {
      names = (await fs.readdir(dir)).filter((name) => name.endsWith('-brief.md'));
    } catch {
      return '';
    }
    let newest = null;
    for (const name of names) {
      try {
        const stat = await fs.stat(path.join(dir, name));
        if (Date.now() - stat.mtimeMs < 36 * 3600_000 && (!newest || stat.mtimeMs > newest.mtime)) newest = { name, mtime: stat.mtimeMs };
      } catch {
        // vanished
      }
    }
    if (!newest) return '';
    try {
      return (await fs.readFile(path.join(dir, newest.name), 'utf8')).slice(0, 8000);
    } catch {
      return '';
    }
  }

  /** my-notes.md: things you want Claude to know from your point of view, across meetings. */
  async myNotes() {
    try {
      return (await fs.readFile(path.join(this.workspace, 'my-notes.md'), 'utf8')).slice(0, 8000);
    } catch {
      return '';
    }
  }

  async addNote({ text, keep = false } = {}) {
    const note = await this.live.addNote(text);
    if (!note) throw new HttpError(400, 'Write a note first.');
    if (keep) {
      const file = path.join(this.workspace, 'my-notes.md');
      let existing = '';
      try {
        existing = await fs.readFile(file, 'utf8');
      } catch {
        existing = '# My notes\n\nThings I want Claude to know from my point of view. Added from the cue card or by hand.\n\n';
      }
      await fs.writeFile(file, `${existing}${existing.endsWith('\n') ? '' : '\n'}- ${today()}: ${note.text}\n`, 'utf8');
    }
    this.broadcast('notes', { notes: this.live.notes });
    return { note, kept: Boolean(keep) };
  }

  async refreshClaudeStatus() {
    const cli = await checkClaude();
    if (!cli.ok) {
      this.claudeStatus = { ok: false, message: cli.message };
    } else {
      const auth = await checkAuth();
      this.claudeStatus = auth.ok ? { ok: true, version: cli.version, detail: auth.detail } : { ok: false, version: cli.version, message: auth.detail };
    }
    return this.claudeStatus;
  }

  // ---------------------------------------------------------------- answer cards
  async planAsk({ question = '', heard = false, who = '', useTranscript = true, trigger = 'manual', hint = '', deep = false } = {}) {
    const cfg = this.cfg;
    const [people, tail, skill, facts, project] = await Promise.all([
      loadStakeholders(this.workspace),
      useTranscript ? readTail(this.live.transcriptPath, cfg.askTranscriptLines) : Promise.resolve({ lines: [] }),
      readSkill(this.workspace, 'ask'),
      readFactsInline(this.workspace),
      this.project(),
    ]);
    if (!String(question).trim() && !tail.lines.length) {
      throw new HttpError(400, 'Type the question. There is no live transcript to read it from.');
    }
    const person = who ? findStakeholder(people, who) : null;
    const [brief, myNotes, prepBrief] = await Promise.all([this.projectBrief(project), this.myNotes(), this.recentPrepBrief()]);
    const meetingNotes = this.live.notes.map((note) => `[${note.time}] ${note.text}`);
    const params = { skill, facts, brief, prepBrief, hint, meetingNotes, myNotes, question, heard, who, person, transcriptLines: tail.lines, me: cfg.me, today: today(), project };
    return {
      params,
      deep: Boolean(deep),
      input: buildAskInput({ ...params, mode: 'deep' }),
      project,
      model: cfg.models.ask,
      trigger,
      who: person?.name ?? (who || null),
      question: heard ? question : null,
      transcriptLines: tail.lines.length,
    };
  }

  async runAsk(plan, emit) {
    this.currentAsk?.abort(); // a newer question replaces the one still running
    const controller = new AbortController();
    this.currentAsk = controller;
    const started = Date.now();
    const speed = this.speedProfile();
    emit('start', {
      model: plan.deep ? plan.model : speed.quickModel,
      pass: plan.deep ? 'deep' : 'quick',
      who: plan.who,
      question: plan.question,
      trigger: plan.trigger,
      transcriptLines: plan.transcriptLines,
      project: plan.project?.name ?? null,
    });
    const forward = (event) => {
      if (event.type !== 'result') emit(event.type, event);
    };
    try {
      let quickText = '';
      if (!plan.deep) {
        // Quick pass: no tools, everything already in the prompt. Usually enough.
        const quick = await runClaude({
          cwd: this.workspace,
          args: quickArgs(speed.quickModel, { effort: speed.quickEffort }),
          env: speed.quickEnv,
          input: buildAskInput({ ...plan.params, mode: 'quick' }),
          signal: controller.signal,
          timeoutMs: 90_000,
          onEvent: forward,
        });
        if (quick.aborted) {
          emit('cancelled', {});
          return;
        }
        if (!quick.result?.ok) {
          emit('error', { message: friendlyError(quick.result?.text || 'Claude did not return an answer.') });
          return;
        }
        if (!plan.project || !notInNotes(quick.result.text)) {
          emit('done', { text: quick.result.text, durationMs: Date.now() - started, costUsd: quick.result.costUsd, turns: quick.result.turns, pass: 'quick', model: speed.quickModel, canSearch: Boolean(plan.project) });
          return;
        }
        quickText = quick.result.text;
        emit('deep', { quick: quickText, model: plan.model });
      }
      // Deep pass: search the connected project's files.
      const { aborted, result } = await runClaude({
        cwd: this.workspace,
        args: askArgs(plan.model, { project: plan.project?.path, effort: speed.deepEffort }),
        env: this.claudeEnv(plan.project),
        input: buildAskInput({ ...plan.params, mode: 'deep', quickAnswer: quickText }),
        signal: controller.signal,
        timeoutMs: 120_000,
        onEvent: forward,
      });
      if (aborted) emit('cancelled', {});
      else if (result?.ok) emit('done', { text: result.text, durationMs: Date.now() - started, costUsd: result.costUsd, turns: result.turns, pass: 'deep', model: plan.model, canSearch: false });
      else emit('error', { message: friendlyError(result?.text || 'Claude did not return an answer.') });
    } catch (err) {
      emit('error', { message: friendlyError(err.message) });
    } finally {
      if (this.currentAsk === controller) this.currentAsk = null;
    }
  }

  /** Which model and effort each pass uses, from the "Answer speed" setting. */
  speedProfile() {
    const { speed, fastModel, models } = this.cfg;
    if (speed === 'fast') return { quickModel: fastModel, quickEnv: { ...process.env, MAX_THINKING_TOKENS: '0' }, quickEffort: undefined, deepEffort: 'low' };
    if (speed === 'thorough') return { quickModel: models.ask, quickEnv: process.env, quickEffort: undefined, deepEffort: undefined };
    return { quickModel: models.ask, quickEnv: process.env, quickEffort: 'low', deepEffort: 'low' };
  }

  stopAsk() {
    this.currentAsk?.abort();
  }

  // ---------------------------------------------------------------- live read of the room
  async runInsights() {
    if (this.insightsRunning) return { skipped: 'A live read is already running.' };
    const lines = this.live.recentText(60);
    if (!lines.length) throw new HttpError(400, 'Nothing has been said yet.');
    this.insightsRunning = true;
    const mark = this.live.lines.length;
    this.broadcast('insights-start', {});
    try {
      const people = await loadStakeholders(this.workspace);
      const brief = await this.projectBrief(await this.project());
      const notes = this.live.notes.map((note) => note.text);
      const input = buildInsightsInput({ people, lines, me: this.cfg.me, title: this.live.meeting.title, brief, notes });
      const { result } = await runClaude({
        cwd: this.workspace,
        args: insightsArgs(this.cfg.models.insights, INSIGHTS_SYSTEM_PROMPT, { effort: 'low' }),
        input,
        timeoutMs: 120_000,
      });
      if (!result?.ok) throw new Error(result?.text || 'Claude did not return a live read.');
      const insights = { ...parseInsights(result.text), at: Date.now(), lines: mark };
      this.live.insights = insights;
      this.broadcast('insights', insights);
      return insights;
    } catch (err) {
      const message = friendlyError(err.message);
      this.broadcast('insights-error', { message });
      throw new HttpError(502, message);
    } finally {
      this.insightsRunning = false;
      this.insightsAt = Date.now();
      this.insightsMark = mark;
    }
  }

  // ---------------------------------------------------------------- prep and debrief
  async planTask(kind, body = {}) {
    if (this.currentTask) throw new HttpError(409, 'A prep or debrief is already running. Wait for it or stop it first.');
    const cfg = this.cfg;
    const [project, skill] = await Promise.all([this.project(), readSkill(this.workspace, kind)]);

    if (kind === 'prep') {
      const details = text(body.details, 8000).trim();
      const attendees = (Array.isArray(body.attendees) ? body.attendees : []).filter((a) => typeof a === 'string' && a.trim()).slice(0, 30);
      if (!details && !attendees.length) throw new HttpError(400, 'Describe the meeting, or choose who is coming.');
      const people = await loadStakeholders(this.workspace);
      const names = attendees.map((attendee) => findStakeholder(people, attendee)?.name ?? attendee.trim());
      const userInput = [details, names.length ? `Attendees: ${names.join(', ')}` : ''].filter(Boolean).join('\n\n');
      const info = await this.briefInfo(project);
      const extras = info ? [`Project brief: ${info.file} (read it first; it summarizes the project and my recent Claude Code sessions).`] : [];
      const mine = await this.myNotes();
      if (mine) extras.push(`My standing notes (my own view):\n${mine}`);
      return { kind, model: cfg.models.prep, project, input: buildTaskInput({ kind, skill, today: today(), me: cfg.me, userInput, project, extras }) };
    }

    let file = text(body.file, 300).trim();
    const fromLive = !file;
    const notes = this.live.insights;
    const title = this.live.meeting.title;
    const myMeetingNotes = this.live.notes.map((note) => `- [${note.time}] ${note.text}`);
    const talk = this.live.talkSummary();
    if (fromLive) {
      file = await this.live.newMeeting();
      if (!file) throw new HttpError(400, 'There is no transcript to debrief yet.');
    }
    const absolute = path.resolve(this.workspace, file);
    const transcriptsDir = path.dirname(this.live.transcriptPath);
    if (!absolute.startsWith(transcriptsDir + path.sep)) throw new HttpError(400, 'Choose a transcript from the transcripts folder.');
    let transcript;
    try {
      transcript = await fs.readFile(absolute, 'utf8');
    } catch {
      throw new HttpError(404, `Transcript not found: ${file}`);
    }
    if (!transcript.trim()) throw new HttpError(400, 'That transcript is empty.');
    const extras = [];
    const info = await this.briefInfo(project);
    if (info) extras.push(`Project brief: ${info.file} (background on the project; you may add new facts from the meeting to it).`);
    if (fromLive && title) extras.push(`Meeting title: ${title}`);
    if (fromLive && talk.myWords + talk.otherWords > 0) {
      extras.push(`Talk share (counted from captions): I spoke ${talk.myShare}% of the words; my longest stretch without a break was ${talk.longestRun} words. Use it in the coaching.`);
    }
    if (fromLive && notes) extras.push(`Live notes taken during the meeting:\n${formatNotes(notes)}`);
    if (fromLive && myMeetingNotes.length) extras.push(`My own notes during the meeting (my view; use them in the debrief and coaching):\n${myMeetingNotes.join('\n')}`);
    const mine = await this.myNotes();
    if (mine) extras.push(`My standing notes (my own view):\n${mine}`);
    const source = path.relative(this.workspace, absolute);
    return {
      kind,
      model: cfg.models.debrief,
      project,
      file: source,
      input: buildTaskInput({ kind, skill, today: today(), me: cfg.me, userInput: transcript, source, project, extras }),
    };
  }

  /** Summarize the connected project and its recent Claude Code sessions into projects/<name>.md. */
  async planDigest() {
    if (this.currentTask) throw new HttpError(409, 'A prep, debrief or project brief is already running.');
    const project = await this.project();
    if (!project) throw new HttpError(400, 'Connect a Claude Code project first.');
    const notes = await extractSessionNotes(project.path);
    const file = path.relative(this.workspace, this.briefPath(project));
    await fs.mkdir(path.dirname(this.briefPath(project)), { recursive: true });
    const input = buildTaskInput({
      kind: 'digest',
      skill: DIGEST_INSTRUCTIONS,
      today: today(),
      me: this.cfg.me,
      userInput: notes.text,
      project,
      extras: [`Write the brief to: ${file} (in the workspace, not in the project). Overwrite it if it exists.`],
    });
    return { kind: 'digest', model: this.cfg.models.digest, project, file, sessions: notes.sessions, input };
  }

  async runTask(plan, emit) {
    const controller = new AbortController();
    this.currentTask = controller;
    const started = Date.now();
    const before = await snapshotFiles(this.workspace);
    emit('start', { kind: plan.kind, model: plan.model, file: plan.file ?? null, project: plan.project?.name ?? null, sessions: plan.sessions ?? null });
    try {
      const { aborted, result } = await runClaude({
        cwd: this.workspace,
        args: taskArgs(plan.model, { workspace: this.workspace, project: plan.project?.path }),
        env: this.claudeEnv(plan.project),
        input: plan.input,
        signal: controller.signal,
        timeoutMs: 20 * 60_000,
        onEvent: (event) => {
          if (event.type !== 'result') emit(event.type, event);
        },
      });
      const changed = await changedFiles(this.workspace, before);
      if (changed.some((file) => file.startsWith('stakeholders/'))) this.broadcast('people-changed', {});
      if (aborted) emit('cancelled', { changed });
      else if (result?.ok) emit('done', { text: result.text, changed, durationMs: Date.now() - started, costUsd: result.costUsd });
      else emit('error', { message: friendlyError(result?.text || 'Claude did not finish.'), changed });
    } catch (err) {
      emit('error', { message: friendlyError(err.message) });
    } finally {
      if (this.currentTask === controller) this.currentTask = null;
    }
  }

  stopTask() {
    this.currentTask?.abort();
  }

  // ---------------------------------------------------------------- people, settings, project
  async addPerson(rawName) {
    const name = String(rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) throw new HttpError(400, 'Give a name.');
    const people = await loadStakeholders(this.workspace);
    const existing = people.find((person) => normalize(person.name) === normalize(name));
    if (existing) return existing;
    const fileName = `${slugify(name)}.md`;
    const file = path.join(this.workspace, 'stakeholders', fileName);
    let template;
    try {
      template = await fs.readFile(path.join(this.workspace, 'stakeholders', '_template.md'), 'utf8');
    } catch {
      template = await fs.readFile(path.join(TEMPLATE_DIR, 'stakeholders', '_template.md'), 'utf8');
    }
    const yamlName = /[:#"'[\]{}]/.test(name) ? `"${name.replace(/"/g, '\\"')}"` : name;
    const body = template
      .replace(/^name: .*$/m, `name: ${yamlName}`)
      .replace(/^role: .*$/m, 'role: ')
      .replace(/^cares_about: .*$/m, 'cares_about: []')
      .replace(/^measured_on: .*$/m, 'measured_on: ')
      .replace(/^detail_level: .*$/m, 'detail_level:     # headline | summary | deep')
      .replace(/^preferred_format: .*$/m, 'preferred_format: ')
      .replace(/^- Lead with \.\.\.; skip \.\.\. unless they ask\.$/m, '- ')
      .replace(/^- What they own, and why they are in my meetings\.$/m, '- ');
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await fs.writeFile(file, body, { flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    this.broadcast('people-changed', {});
    return toProfile(fileName, await fs.readFile(file, 'utf8'));
  }

  async setProject(input) {
    let project = null;
    try {
      project = input ? await checkProjectPath(input) : null;
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    this.cfg = await saveConfig(this.workspace, { project: project?.path ?? '' });
    this.broadcast('settings', this.publicSettings());
    return project;
  }

  listProjects() {
    return listClaudeProjects();
  }

  publicSettings() {
    const { me, meAliases, autoAnswer, liveInsights, insightsEverySeconds, models, project, speed } = this.cfg;
    return { me, meAliases, autoAnswer, liveInsights, insightsEverySeconds, models, project, speed };
  }

  async saveSettings(body = {}) {
    const patch = {};
    if (typeof body.me === 'string') patch.me = body.me;
    if (Array.isArray(body.meAliases)) patch.meAliases = body.meAliases;
    if (typeof body.autoAnswer === 'boolean') patch.autoAnswer = body.autoAnswer;
    if (typeof body.liveInsights === 'boolean') patch.liveInsights = body.liveInsights;
    if (body.insightsEverySeconds !== undefined) patch.insightsEverySeconds = Number(body.insightsEverySeconds);
    if (body.models && typeof body.models === 'object') patch.models = body.models;
    if (typeof body.speed === 'string') patch.speed = body.speed;
    this.cfg = await saveConfig(this.workspace, patch);
    this.broadcast('settings', this.publicSettings());
    return this.publicSettings();
  }

  // ---------------------------------------------------------------- transcript and meetings
  /** Pasted text: lines may carry their own "[time] Speaker: text"; otherwise `speaker` is used. */
  addTranscriptText(rawText, rawSpeaker = '') {
    const speaker = text(rawSpeaker, 80).trim();
    const items = text(rawText, 20_000)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parsed = parseLine(line);
        return { time: parsed.time ?? '', speaker: parsed.speaker || speaker || 'Unknown', text: parsed.speaker ? parsed.text : line.replace(/^\[[^\]]*\]\s*/, '') };
      });
    return this.live.addLines(items);
  }

  newMeeting(title = '') {
    return this.live.newMeeting({ title: text(title, 160) });
  }

  /** A Markdown or text file inside the workspace, for showing briefs and debriefs. */
  async readWorkspaceFile(rel) {
    const clean = text(rel, 400).trim();
    if (!/\.(md|txt)$/i.test(clean)) throw new HttpError(400, 'Only .md and .txt files can be shown.');
    let absolute;
    let root;
    try {
      root = await fs.realpath(this.workspace);
      absolute = await fs.realpath(path.resolve(this.workspace, clean));
    } catch {
      throw new HttpError(404, `Not found: ${clean}`);
    }
    if (!absolute.startsWith(root + path.sep)) throw new HttpError(400, 'That file is outside the workspace.');
    const stat = await fs.stat(absolute);
    if (stat.size > 400_000) throw new HttpError(413, 'That file is too large to show.');
    return { path: path.relative(root, absolute), text: await fs.readFile(absolute, 'utf8') };
  }

  async listTranscripts() {
    const dir = path.dirname(this.live.transcriptPath);
    let names = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      return [];
    }
    const files = [];
    for (const name of names) {
      if (!name.endsWith('.txt') || name === path.basename(this.live.transcriptPath)) continue;
      try {
        const stat = await fs.stat(path.join(dir, name));
        files.push({ file: path.relative(this.workspace, path.join(dir, name)), size: stat.size, mtime: stat.mtimeMs });
      } catch {
        // skip
      }
    }
    return files.sort((a, b) => b.mtime - a.mtime).slice(0, 40);
  }

  async state({ recheck = false } = {}) {
    if (recheck || !this.claudeStatus) await this.refreshClaudeStatus().catch(() => {});
    const [people, project, transcripts] = await Promise.all([loadStakeholders(this.workspace), this.project(), this.listTranscripts()]);
    const brief = await this.briefInfo(project);
    return {
      brief,
      workspace: path.basename(this.workspace),
      workspacePath: this.workspace,
      me: this.cfg.me,
      settings: this.publicSettings(),
      project,
      stakeholders: people,
      live: this.live.snapshot(),
      claude: this.claudeStatus,
      transcripts,
      busy: { ask: Boolean(this.currentAsk), task: Boolean(this.currentTask), insights: this.insightsRunning },
    };
  }
}
