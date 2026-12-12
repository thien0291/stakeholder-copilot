import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { appendTranscript, readTail, parseLine } from './transcript.js';

const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const pad = (n) => String(n).padStart(2, '0');
export const clock = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
const fileStamp = (date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;

const PARTIAL_TTL_MS = 20_000;
export const wordCount = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
export const EXTENSION_TTL_MS = 15_000;

export function slugify(text) {
  const slug = String(text ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'meeting';
}

const VI_QUESTION = /(không|chưa|bao giờ|bao nhiêu|thế nào|tại sao|vì sao|được không|phải không|nhỉ|hả)\s*[?.!]?$/i;
const EN_QUESTION = /^(what|how|when|why|where|who|which|whose|can|could|do|does|did|is|are|was|were|will|would|should|have|has)\b/i;

/**
 * Good enough for captions: Meet and Teams punctuate English questions; Vietnamese gets a word list.
 * Speech heard in the room often has no "?", so an English question word at the start of a longer line counts too.
 */
export function looksLikeQuestion(text) {
  const t = String(text ?? '').trim();
  if (t.length < 6) return false;
  return t.includes('?') || VI_QUESTION.test(t) || (EN_QUESTION.test(t) && wordCount(t) >= 4);
}

/**
 * The meeting happening right now: final lines (also appended to transcripts/live.txt),
 * in-progress caption lines, who has spoken, and the live read of the room.
 * Events: 'transcript' { lines, partials } and 'meeting' { archived, meeting }.
 */
export class LiveMeeting extends EventEmitter {
  constructor({ workspace, transcriptFile = 'transcripts/live.txt', resolveSpeaker = (name) => ({ name, me: false }) }) {
    super();
    this.workspace = workspace;
    this.transcriptPath = path.resolve(workspace, transcriptFile);
    this.resolveSpeaker = resolveSpeaker;
    this.extension = null;
    this.roomSeenAt = 0; // the cue card listening in the room (an in-person meeting)
    this.reset();
  }

  reset({ title = '', platform = '', key = '' } = {}) {
    this.meeting = { key, title, platform, startedAt: Date.now() };
    this.lines = [];
    this.partials = new Map();
    this.finalIds = new Set();
    this.speakers = new Map();
    this.insights = null;
    this.notes = [];
    // How much I talk: totals, my current uninterrupted stretch, and my longest one.
    this.talk = { myWords: 0, otherWords: 0, myRun: 0, longestRun: 0 };
    this.finalCount = 0; // final lines so far, to tell my live caption from one left over before someone else spoke
    this.otherAt = 0;
  }

  countTalk(line) {
    const n = wordCount(line.text);
    this.finalCount += 1;
    if (!line.me) this.otherAt = this.finalCount;
    if (line.me) {
      this.talk.myWords += n;
      this.talk.myRun += n;
      this.talk.longestRun = Math.max(this.talk.longestRun, this.talk.myRun);
    } else {
      this.talk.otherWords += n;
      this.talk.myRun = 0;
    }
  }

  /** My current stretch of talking, including what I'm saying right now. */
  currentRun() {
    let run = this.talk.myRun;
    for (const partial of this.partials.values()) {
      if (partial.me) {
        if (partial.at >= this.otherAt) run += wordCount(partial.text);
      } else if (wordCount(partial.text) >= 3) {
        return 0; // someone else has started talking
      }
    }
    return run;
  }

  talkSummary() {
    const total = this.talk.myWords + this.talk.otherWords;
    return { ...this.talk, myRun: this.currentRun(), myShare: total ? Math.round((100 * this.talk.myWords) / total) : 0 };
  }

  /** Your own notes for this meeting, kept next to live.txt and archived with it. */
  get notesPath() {
    return path.join(path.dirname(this.transcriptPath), 'live.notes.md');
  }

  async addNote(text) {
    const clean = clip(String(text ?? ''), 1000).replace(/\s+/g, ' ').trim();
    if (!clean) return null;
    const note = { time: clock(new Date()).slice(0, 5), text: clean };
    this.notes.push(note);
    await fs.mkdir(path.dirname(this.notesPath), { recursive: true });
    await fs.appendFile(this.notesPath, `- [${note.time}] ${note.text}\n`, 'utf8');
    return note;
  }

  get hasContent() {
    return this.lines.length > 0 || this.partials.size > 0;
  }

  /** live.meta.json remembers which meeting live.txt belongs to, across restarts. */
  get metaPath() {
    return path.join(path.dirname(this.transcriptPath), 'live.meta.json');
  }

  async saveMeta() {
    try {
      await fs.mkdir(path.dirname(this.metaPath), { recursive: true });
      await fs.writeFile(this.metaPath, `${JSON.stringify(this.meeting)}\n`, 'utf8');
    } catch {
      // not critical: worst case a restart can't tell meetings apart
    }
  }

  /** After a restart, pick up the current live.txt so nothing said so far is lost. */
  async load() {
    const tail = await readTail(this.transcriptPath, 400);
    this.lines = tail.lines.map((raw, index) => {
      const parsed = parseLine(raw);
      const who = this.resolveSpeaker(parsed.speaker || 'Unknown');
      return { id: `file-${index}`, time: parsed.time || '', speaker: who.name, text: parsed.text, me: who.me };
    });
    for (const line of this.lines) {
      this.countSpeaker(line.speaker, line.me, 1);
      this.countTalk(line);
    }
    try {
      this.notes = (await fs.readFile(this.notesPath, 'utf8'))
        .split(/\r?\n/)
        .map((line) => /^- \[(\d\d:\d\d)\] (.+)$/.exec(line))
        .filter(Boolean)
        .map(([, time, text]) => ({ time, text }));
    } catch {
      this.notes = [];
    }
    let meta = null;
    try {
      meta = JSON.parse(await fs.readFile(this.metaPath, 'utf8'));
    } catch {
      meta = null;
    }
    if (meta && typeof meta === 'object') {
      this.meeting = {
        key: clip(meta.key, 240),
        title: clip(meta.title, 160),
        platform: clip(meta.platform, 24),
        startedAt: Number(meta.startedAt) || Date.now(),
      };
    } else if (this.lines.length) {
      // Lines from an earlier, unknown meeting: archive them when the next real meeting starts.
      this.meeting.key = 'earlier';
      try {
        this.meeting.startedAt = Math.round((await fs.stat(this.transcriptPath)).mtimeMs) || Date.now();
      } catch {
        // keep now
      }
    }
  }

  countSpeaker(name, me, add) {
    const entry = this.speakers.get(name) ?? { name, count: 0, me, lastAt: 0 };
    entry.count += add;
    entry.lastAt = Date.now();
    entry.me = me;
    this.speakers.set(name, entry);
  }

  /** Caption events from the browser extension. */
  async ingest(payload = {}) {
    const now = Date.now();
    const platform = clip(payload.platform, 24);
    const title = clip(payload.title, 160).trim();
    const key = clip(payload.meetingKey, 240);
    if (platform === 'room') {
      // Lines heard by the cue card itself; the extension's own status stays as it was.
      this.roomSeenAt = now;
    } else {
      this.extension = {
        platform,
        title,
        url: clip(payload.url, 400),
        captionsOn: payload.captionsOn === true,
        inMeeting: payload.inMeeting === true,
        selfName: clip(payload.selfName, 80).trim(),
        seenAt: now,
      };
    }

    // Only captions (not a bare heartbeat) may switch meetings: another tab that's still open
    // must not reset the meeting in progress.
    const hasEvents = Array.isArray(payload.events) && payload.events.length > 0;
    let archived = null;
    if (key && this.meeting.key && key !== this.meeting.key && this.hasContent && hasEvents) {
      archived = await this.archive();
      this.reset({ key, title, platform });
      await this.saveMeta();
      this.emit('meeting', { archived, meeting: this.meeting });
    } else if (key && key !== this.meeting.key && (hasEvents || !this.meeting.key)) {
      this.meeting.key = key;
      this.meeting.title = title || this.meeting.title;
      this.meeting.platform = platform || this.meeting.platform;
      await this.saveMeta();
      this.emit('meeting', { archived: null, meeting: this.meeting });
    } else if (title && !this.meeting.title) {
      this.meeting.title = title;
      await this.saveMeta();
    }

    const added = [];
    let partialsChanged = false;
    for (const event of Array.isArray(payload.events) ? payload.events.slice(0, 300) : []) {
      const id = clip(event?.id, 120);
      if (!id || this.finalIds.has(id)) continue;
      const text = clip(String(event.text ?? ''), 6000).replace(/\s+/g, ' ').trim();
      const who = this.resolveSpeaker(clip(event.speaker, 80).trim() || 'Unknown');
      if (event.final === true) {
        this.finalIds.add(id);
        if (this.partials.delete(id)) partialsChanged = true;
        if (!text) continue;
        const line = { id, time: clock(new Date(now)), speaker: who.name, text, me: who.me };
        this.lines.push(line);
        added.push(line);
        this.countSpeaker(who.name, who.me, 1);
        this.countTalk(line);
      } else if (text) {
        this.partials.set(id, { id, speaker: who.name, text, me: who.me, updatedAt: now, at: this.finalCount });
        if (!this.speakers.has(who.name)) this.countSpeaker(who.name, who.me, 0);
        partialsChanged = true;
      }
    }
    if (this.prunePartials(now)) partialsChanged = true;
    if (added.length) await this.persist(added);
    if (added.length || partialsChanged) this.emit('transcript', { lines: added, partials: this.partialList() });
    return { added: added.length, archived };
  }

  /** Lines typed or pasted in the cue card. */
  async addLines(items) {
    const now = new Date();
    const added = [];
    for (const item of items) {
      const text = clip(String(item?.text ?? ''), 6000).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const time = /^\d{1,2}:\d{2}(:\d{2})?$/.test(item.time ?? '') ? item.time : clock(now);
      const who = this.resolveSpeaker(clip(item.speaker, 80).trim() || 'Unknown');
      const line = { id: `manual-${now.getTime()}-${added.length}`, time, speaker: who.name, text, me: who.me };
      this.lines.push(line);
      added.push(line);
      this.countSpeaker(who.name, who.me, 1);
      this.countTalk(line);
    }
    if (added.length) {
      await this.persist(added);
      this.emit('transcript', { lines: added, partials: this.partialList() });
    }
    return added.length;
  }

  async persist(lines) {
    await appendTranscript(this.transcriptPath, lines.map((line) => `[${line.time}] ${line.speaker}: ${line.text}`).join('\n'));
  }

  prunePartials(now = Date.now()) {
    let removed = false;
    for (const [id, partial] of this.partials) {
      if (now - partial.updatedAt > PARTIAL_TTL_MS) {
        this.partials.delete(id);
        removed = true;
      }
    }
    return removed;
  }

  partialList() {
    return [...this.partials.values()].map(({ id, speaker, text, me }) => ({ id, speaker, text, me }));
  }

  /** Move live.txt to transcripts/<date>-<title>.txt. Returns the workspace-relative path, or null if empty. */
  async archive() {
    let text = '';
    try {
      text = await fs.readFile(this.transcriptPath, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (!text.trim()) return null;
    const dir = path.dirname(this.transcriptPath);
    const base = `${fileStamp(new Date(this.meeting.startedAt))}-${slugify(this.meeting.title || this.meeting.platform || 'meeting')}`;
    let target = path.join(dir, `${base}.txt`);
    for (let n = 2; await fs.access(target).then(() => true, () => false); n += 1) target = path.join(dir, `${base}-${n}.txt`);
    await fs.rename(this.transcriptPath, target);
    try {
      await fs.rename(this.notesPath, target.replace(/\.txt$/, '-notes.md'));
    } catch {
      // no notes for this meeting
    }
    return path.relative(this.workspace, target);
  }

  /** Archive the current transcript (if any) and start a fresh meeting. */
  async newMeeting({ title = '' } = {}) {
    const archived = await this.archive();
    const platform = this.extension?.platform ?? '';
    this.reset({ title: clip(title, 160).trim(), platform, key: '' });
    await this.saveMeta();
    this.emit('meeting', { archived, meeting: this.meeting });
    return archived;
  }

  status(now = Date.now()) {
    return {
      meeting: { key: this.meeting.key, title: this.meeting.title, platform: this.meeting.platform, startedAt: this.meeting.startedAt, lines: this.lines.length },
      talk: this.talkSummary(),
      room: { listening: now - this.roomSeenAt < EXTENSION_TTL_MS },
      extension: this.extension ? { ...this.extension, connected: now - this.extension.seenAt < EXTENSION_TTL_MS } : null,
    };
  }

  snapshot(limit = 120) {
    this.prunePartials();
    return {
      ...this.status(),
      lines: this.lines.slice(-limit),
      partials: this.partialList(),
      speakers: [...this.speakers.values()],
      insights: this.insights,
      notes: this.notes,
    };
  }

  recentText(n = 40) {
    return this.lines.slice(-n).map((line) => `[${line.time}] ${line.speaker}: ${line.text}`);
  }
}
