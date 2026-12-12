// Cue card front end. Plain JavaScript, no build step, no dependencies.
// Everything from the server or Claude is inserted with textContent (never innerHTML).

import { parseCard } from './card.js';

const token = document.querySelector('meta[name="copilot-token"]')?.content ?? '';
const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
};

const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const STANCES = new Set(['supportive', 'neutral', 'skeptical']);
const CUE_WORDS = { idle: 'Standing by', standby: 'Thinking', go: 'Ready', error: 'Problem', stopped: 'Stopped' };
const PLATFORM_NAMES = { meet: 'Google Meet', teams: 'Teams', room: 'In the room' };
const TABS = ['live', 'prep', 'debrief', 'settings'];

const state = {
  people: [],
  room: new Set(),
  newcomers: new Set(),
  speaking: new Map(),
  prepPicked: null,
  me: 'Me',
  workspace: '',
  workspacePath: '',
  settings: { models: {} },
  project: null,
  brief: null,
  projects: [],
  claude: null,
  transcripts: [],
  live: { meeting: { lines: 0 }, extension: null, room: null, lines: [], partials: [], insights: null },
  ask: { controller: null, mode: null, model: '' },
  lastAuto: null,
  lastAsk: null, // the last question asked, so "Search the project" can ask it again
  heardQuestion: '', // a caption question copied into the box by Refine
  task: { controller: null, kind: null },
};

const normalize = (value) =>
  String(value ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const stanceKey = (stance) => (STANCES.has(String(stance).toLowerCase()) ? String(stance).toLowerCase() : 'unknown');
const firstName = (name) => String(name).split(/\s+/)[0] || name;
const timeOf = (ms) => new Date(ms).toTimeString().slice(0, 5);

function findPerson(name) {
  const key = normalize(name);
  if (!key) return null;
  return (
    state.people.find((person) => normalize(person.name) === key || normalize(person.id) === key) ??
    state.people.find((person) => normalize(person.name).split(' ')[0] === key) ??
    null
  );
}

// ---------------------------------------------------------------- server calls
function api(path, { method = 'GET', body, signal } = {}) {
  const headers = { 'X-Copilot-Token': token };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
}

async function getJson(path) {
  const res = await api(path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
  return data;
}

async function postJson(path, body = {}) {
  const res = await api(path, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
  return data;
}

async function readServerEvents(stream, onEvent) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      let payload = {};
      try {
        payload = JSON.parse(data.join('\n') || '{}');
      } catch {
        payload = {};
      }
      onEvent(event, payload);
    }
  }
}

async function streamPost(path, body, signal, onEvent) {
  const res = await api(path, { method: 'POST', body, signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `The server answered ${res.status}.`);
  }
  await readServerEvents(res.body, onEvent);
}

// ---------------------------------------------------------------- tabs
function showTab(name) {
  const target = TABS.includes(name) ? name : 'live';
  for (const tab of TABS) {
    const selected = tab === target;
    $(`tab-${tab}`).setAttribute('aria-selected', String(selected));
    $(`tab-${tab}`).tabIndex = selected ? 0 : -1;
    $(`panel-${tab}`).hidden = !selected;
  }
  if (target === 'settings') loadProjects();
  if (target === 'prep') renderPrepPeople();
  if (target === 'debrief') renderDebrief();
  history.replaceState(null, '', `#${target}`);
}

for (const tab of TABS) {
  $(`tab-${tab}`).addEventListener('click', () => showTab(tab));
  $(`tab-${tab}`).addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const next = TABS[(TABS.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    showTab(next);
    $(`tab-${next}`).focus();
  });
}

// ---------------------------------------------------------------- status
function setCue(kind, word) {
  $('cue-light').dataset.state = kind === 'stopped' ? 'idle' : kind;
  $('cue-word').textContent = word ?? CUE_WORDS[kind] ?? '';
  $('card').dataset.state = kind;
}

function showClaudeStatus() {
  const claude = state.claude;
  if (!claude || claude.ok) {
    $('banner').hidden = true;
  } else {
    const message = String(claude.message || 'unknown problem').replace(/\.$/, '');
    const hint = /auth login/.test(message) ? '' : '\nIn a terminal, run: claude auth login';
    $('banner-text').textContent = `Claude Code isn't ready: ${message}.${hint}\nThen press Check again.`;
    $('banner').hidden = false;
  }
  $('claude-status').textContent = claude?.ok ? `Signed in and ready. ${claude.version ?? ''}` : `Not ready: ${claude?.message ?? 'checking…'}`;
  $('workspace-path').textContent = state.workspacePath ? `Meeting workspace: ${state.workspacePath}` : '';
}

function renderMeetingPill() {
  const { extension, meeting } = state.live;
  let pillState = 'none';
  let text = 'No meeting connected';
  const app = PLATFORM_NAMES[extension?.platform] ?? 'Meeting';
  if (extension?.connected) {
    if (!extension.inMeeting) {
      pillState = 'idle';
      text = `${app} open, not in a call`;
    } else if (!extension.captionsOn) {
      pillState = 'warn';
      text = `${app}: turn on captions`;
    } else {
      pillState = 'live';
      text = `${app}: ${meeting.title || extension.title || 'live'}`;
    }
  } else if (listen.on || state.live.room?.listening) {
    pillState = 'live';
    text = `In the room: ${listen.on ? 'listening' : 'heard recently'}`;
  } else if (meeting.lines) {
    pillState = 'idle';
    text = `${meeting.title || 'Meeting'}: ${meeting.lines} lines`;
  }
  $('meeting-pill').dataset.state = pillState;
  $('meeting-text').textContent = text;

  if (!extension) $('ext-status').textContent = 'Not seen yet. Install it, then open a Meet or Teams call.';
  else if (!extension.connected) $('ext-status').textContent = `Last seen at ${timeOf(extension.seenAt)} on ${app}.`;
  else $('ext-status').textContent = `Connected to ${app}${extension.inMeeting ? ', in a call' : ''}${extension.captionsOn ? ', captions on' : ', captions off'}.`;

  $('debrief-current').textContent = meeting.lines
    ? `Current meeting: ${meeting.title || 'untitled'}, ${meeting.lines} lines so far.`
    : 'No live transcript yet. You can still debrief a saved transcript.';
  $('debrief-live').disabled = !meeting.lines || Boolean(state.task.controller);
}

function renderProjectPill() {
  const project = state.project;
  $('project-pill').dataset.state = project ? (state.brief ? 'on' : 'warn') : 'none';
  $('project-text').textContent = project ? `Project: ${project.name}${state.brief ? '' : ', no brief yet'}` : 'No project';
  if (!state.task.controller || state.task.kind !== 'digest') {
    $('brief-status').textContent = !project
      ? 'Connect a project first.'
      : state.brief
        ? `Brief: ${state.brief.file}, updated ${new Date(state.brief.updatedAt).toLocaleString()}.`
        : 'No brief yet. Build it so live answers know this project.';
  }
  $('brief-build').disabled = !project || Boolean(state.task.controller);
  $('project-current').textContent = project
    ? `Connected: ${project.path}${project.hasClaudeMd ? ' (with CLAUDE.md)' : ''}`
    : 'No project connected. Answers use only your meeting workspace.';
  $('prep-hint').textContent = `Uses ${state.settings.models.prep ?? 'opus'}${project ? ` and reads ${project.name}` : ''}. It takes a minute or two.`;
  $('debrief-hint').textContent = `Uses ${state.settings.models.debrief ?? 'opus'}. Updates profiles, facts.md and coaching-log.md in your workspace.`;
}

$('meeting-pill').addEventListener('click', () => showTab('settings'));
$('project-pill').addEventListener('click', () => showTab('settings'));

// ---------------------------------------------------------------- the room
const roomKey = () => `stakeholder-copilot.room.${state.workspace}`;

function loadRoom() {
  try {
    const ids = JSON.parse(localStorage.getItem(roomKey()) || '[]');
    state.room = new Set(ids.filter((id) => state.people.some((person) => person.id === id)));
  } catch {
    state.room = new Set();
  }
}

function saveRoom() {
  try {
    localStorage.setItem(roomKey(), JSON.stringify([...state.room]));
  } catch {
    // private mode: the room just isn't remembered
  }
}

const peopleInRoom = () => state.people.filter((person) => state.room.has(person.id));

/** Someone spoke: put them in the room, or offer to create a profile for a new voice. */
function noteSpeaker(name, me) {
  if (me || !name || name === 'Unknown') return;
  const person = findPerson(name);
  if (person) {
    state.speaking.set(person.id, Date.now());
    if (!state.room.has(person.id)) {
      state.room.add(person.id);
      saveRoom();
      renderWho();
      renderPeople();
    }
  } else if (!state.newcomers.has(name)) {
    state.newcomers.add(name);
    renderNewcomers();
  }
}

function renderRoom() {
  if (!state.people.length) {
    $('room-chips').replaceChildren(el('p', 'empty-note', 'No profiles yet. People who speak will show up as new voices.'));
    return;
  }
  const now = Date.now();
  $('room-chips').replaceChildren(
    ...state.people.map((person) => {
      const chip = el('button', 'chip', firstName(person.name));
      chip.type = 'button';
      chip.dataset.stance = stanceKey(person.stance);
      chip.title = person.role ? `${person.name}, ${person.role}` : person.name;
      chip.setAttribute('aria-pressed', String(state.room.has(person.id)));
      if (now - (state.speaking.get(person.id) ?? 0) < 8000) chip.classList.add('speaking');
      chip.addEventListener('click', () => {
        if (state.room.has(person.id)) state.room.delete(person.id);
        else state.room.add(person.id);
        saveRoom();
        renderRoom();
        renderWho();
        renderPeople();
      });
      return chip;
    }),
  );
}

function renderNewcomers() {
  const names = [...state.newcomers].filter((name) => !findPerson(name));
  $('newcomers').hidden = names.length === 0;
  $('newcomer-chips').replaceChildren(
    ...names.map((name) => {
      const chip = el('button', 'chip newcomer', name);
      chip.type = 'button';
      chip.title = `Create a profile for ${name}`;
      chip.addEventListener('click', async () => {
        chip.disabled = true;
        try {
          const { person } = await postJson('/api/people', { name });
          state.newcomers.delete(name);
          await refreshPeople();
          state.room.add(person.id);
          saveRoom();
          renderAllPeople();
        } catch (err) {
          chip.disabled = false;
          chip.title = err.message;
        }
      });
      return chip;
    }),
  );
}

function renderWho() {
  const current = $('who').value;
  const inRoom = peopleInRoom();
  const others = state.people.filter((person) => !state.room.has(person.id));
  const option = (value, label) => {
    const node = el('option', '', label);
    node.value = value;
    return node;
  };
  const nodes = [option('', 'Work it out')];
  if (inRoom.length) {
    const group = el('optgroup');
    group.label = 'In the room';
    group.append(...inRoom.map((person) => option(person.id, person.name)));
    nodes.push(group);
  }
  if (others.length) {
    const group = el('optgroup');
    group.label = inRoom.length ? 'Not in the room' : 'People';
    group.append(...others.map((person) => option(person.id, person.name)));
    nodes.push(group);
  }
  $('who').replaceChildren(...nodes);
  $('who').value = state.people.some((person) => person.id === current) ? current : '';
}

function personRow(key, value, className = '') {
  if (!value) return null;
  const row = el('span', `person-row ${className}`.trim());
  row.append(el('span', 'person-key', key), el('span', 'person-value', value));
  return row;
}

function insightFor(person) {
  return state.live.insights?.people.find((entry) => findPerson(entry.name)?.id === person.id) ?? null;
}

function renderPeople() {
  const inRoom = peopleInRoom();
  const list = inRoom.length ? inRoom : state.people;
  $('people-note').textContent = state.people.length && !inRoom.length ? 'People are added to the room when they speak, or mark them above.' : '';
  $('people').replaceChildren(
    ...list.map((person) => {
      const card = el('button', 'person');
      card.type = 'button';
      const live = insightFor(person);
      card.dataset.stance = stanceKey(live && live.signal !== 'unknown' ? live.signal : person.stance);
      card.setAttribute('aria-pressed', String($('who').value === person.id));
      card.setAttribute('aria-label', `${person.name}: choose as the person asking`);
      const top = el('span', 'person-top');
      top.append(el('span', 'person-name', person.name));
      if (person.role) top.append(el('span', 'person-role', person.role));
      top.append(el('span', 'person-stance', stanceKey(live && live.signal !== 'unknown' ? live.signal : person.stance)));
      const wants = [person.detailLevel, person.preferredFormat].filter(Boolean).join(': ');
      const parts = [
        top,
        personRow('Cares about', person.caresAbout.join(', ')),
        personRow('Wants', wants),
        personRow('Answer by', person.howToAnswer[0]),
        personRow('Open concern', person.openConcerns[0]),
      ];
      if (live && (live.focus || live.openQuestion || live.evidence)) {
        const block = el('span', 'person-live');
        const rows = [
          personRow('Right now', live.focus),
          personRow('Said', live.evidence ? `“${live.evidence}”` : ''),
          personRow('Waiting on', live.openQuestion, 'person-ask'),
        ].filter(Boolean);
        block.append(...rows);
        parts.push(block);
      }
      card.append(...parts.filter(Boolean));
      card.addEventListener('click', () => {
        $('who').value = person.id;
        renderPeople();
        $('question').focus();
      });
      return card;
    }),
  );
}

function renderCoach() {
  const insights = state.live.insights;
  const coach = $('coach');
  if (!insights?.coach) {
    coach.hidden = true;
    return;
  }
  coach.replaceChildren(el('strong', '', 'Coach'), el('span', '', insights.coach));
  coach.title = insights.summary || '';
  coach.hidden = false;
}

function renderAllPeople() {
  renderRoom();
  renderSpeakerChips();
  renderNewcomers();
  renderWho();
  renderPeople();
  renderCoach();
}

setInterval(renderRoom, 4000); // fade the "speaking" ring

// ---------------------------------------------------------------- listen in the room (in-person meetings)
// The browser's own speech recognition turns what it hears into transcript lines. It can't tell
// voices apart, so "Speaking now" says who is talking. Chrome sends the audio to Google for this,
// Edge to Microsoft: the status line says so when listening starts.
const speechApi = () => window.SpeechRecognition || window.webkitSpeechRecognition || null;
const LANG_KEY = 'stakeholder-copilot.listen-lang';
const listen = {
  rec: null,
  on: false,
  key: '',
  run: 0, // one recognition session; the browser ends them now and then, and they restart
  speaker: '', // '' = someone in the room, 'me' = me, or a person's name
  speakerOf: new Map(), // result index -> who was speaking when it started
  pending: new Map(), // partial lines waiting to be sent
  timer: null,
  heartbeat: null,
  failures: 0, // sessions that ended within 2 seconds in a row: the browser keeps refusing
};

const speakerName = () => (listen.speaker === 'me' ? state.me || 'Me' : listen.speaker || 'Someone in the room');

function renderSpeakerChips() {
  const people = state.people.filter((person) => state.room.has(person.id));
  const choices = [
    { value: '', label: 'Someone in the room' },
    { value: 'me', label: 'Me' },
    ...people.map((person) => ({ value: person.name, label: firstName(person.name) })),
  ];
  if (listen.speaker && listen.speaker !== 'me' && !people.some((person) => person.name === listen.speaker)) listen.speaker = '';
  $('speaker-chips').replaceChildren(
    ...choices.map((choice) => {
      const chip = el('button', 'chip', choice.label);
      chip.type = 'button';
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(listen.speaker === choice.value));
      chip.setAttribute('aria-pressed', String(listen.speaker === choice.value));
      chip.addEventListener('click', () => setSpeaker(choice.value));
      return chip;
    }),
  );
}

function setSpeaker(value) {
  if (listen.speaker === value) return;
  listen.speaker = value;
  renderSpeakerChips();
  // End the current sentence so its words stay with the person who said them; listening restarts.
  if (listen.on) listen.rec?.stop();
}

function roomMeetingKey() {
  const { meeting, extension } = state.live;
  if (meeting.platform === 'room' && meeting.key) return meeting.key; // carry on with this in-person meeting
  if (extension?.connected && extension.inMeeting && meeting.key) return meeting.key; // add the room to the call
  return `room:${Date.now()}`;
}

async function sendRoom(events) {
  try {
    await fetch('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'room', title: 'In-person meeting', meetingKey: listen.key, inMeeting: true, captionsOn: true, events }),
    });
  } catch {
    $('listen-status').textContent = "Can't reach the cue card server.";
  }
}

function flushPartials() {
  listen.timer = null;
  const events = [...listen.pending.values()];
  listen.pending.clear();
  if (events.length) sendRoom(events);
}

function onSpeech(event) {
  const finals = [];
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const result = event.results[i];
    const text = result[0]?.transcript?.trim() ?? '';
    if (!listen.speakerOf.has(i)) listen.speakerOf.set(i, speakerName());
    const id = `room-${listen.key}-${listen.run}-${i}`;
    const line = { id, speaker: listen.speakerOf.get(i), text, final: result.isFinal };
    if (result.isFinal) {
      listen.pending.delete(id);
      finals.push(line);
    } else if (text) {
      listen.pending.set(id, line);
    }
  }
  if (finals.length) sendRoom(finals);
  if (listen.pending.size && !listen.timer) listen.timer = setTimeout(flushPartials, 250);
}

const SPEECH_ERRORS = {
  'not-allowed': 'The browser blocked the microphone. Allow it for this page (the icon in the address bar), then try again.',
  'service-not-allowed': 'This browser does not allow speech recognition here. Try Chrome or Edge.',
  'audio-capture': 'No microphone found.',
  'language-not-supported': 'This browser cannot recognise that language.',
};

function startRecognizer() {
  const Recognition = speechApi();
  const rec = new Recognition();
  rec.lang = $('listen-lang').value;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = onSpeech;
  rec.onerror = (event) => {
    if (event.error === 'no-speech' || event.error === 'aborted') return; // silence: it restarts
    const message = SPEECH_ERRORS[event.error];
    if (message) {
      stopListening(message);
    } else if (event.error === 'network') {
      $('listen-status').textContent = "The browser's speech service can't be reached. Retrying… Check the internet connection.";
    } else {
      $('listen-status').textContent = `Speech recognition problem: ${event.error}. Retrying…`;
    }
  };
  const startedAt = Date.now();
  rec.onend = () => {
    if (listen.rec !== rec) return;
    flushPartials();
    if (!listen.on) return;
    listen.failures = Date.now() - startedAt < 2000 ? listen.failures + 1 : 0;
    if (listen.failures > 8) {
      stopListening('Listening stopped: the browser keeps ending speech recognition. Press Listen in the room to try again.');
      return;
    }
    // The browser ends recognition after a pause or about a minute: start a new session.
    listen.run += 1;
    listen.speakerOf = new Map();
    setTimeout(() => {
      if (listen.on && listen.rec === rec) {
        try {
          listen.rec = startRecognizer();
        } catch (err) {
          stopListening(`Listening stopped: ${err.message}`);
        }
      }
    }, 300);
  };
  rec.start();
  return rec;
}

function startListening() {
  if (!speechApi()) {
    $('listen-status').textContent = 'This browser has no speech recognition. Use Chrome or Edge.';
    return;
  }
  listen.key = roomMeetingKey();
  listen.run = 0;
  listen.failures = 0;
  listen.speakerOf = new Map();
  try {
    listen.on = true;
    listen.rec = startRecognizer();
  } catch (err) {
    stopListening(`Can't start listening: ${err.message}`);
    return;
  }
  sendRoom([]);
  listen.heartbeat = setInterval(() => sendRoom([]), 5000);
  const service = /Edg\//.test(navigator.userAgent) ? 'Microsoft' : 'Google';
  $('listen-status').textContent = `Listening. Your browser sends the audio to ${service} to turn it into text. Tell everyone in the room.`;
  renderListen();
}

function stopListening(message = '') {
  listen.on = false;
  const rec = listen.rec;
  listen.rec = null;
  try {
    rec?.stop();
  } catch {
    // already stopped
  }
  clearInterval(listen.heartbeat);
  listen.heartbeat = null;
  flushPartials();
  $('listen-status').textContent = message;
  renderListen();
}

function renderListen() {
  $('listen-toggle').setAttribute('aria-pressed', String(listen.on));
  $('listen-toggle').textContent = listen.on ? 'Stop listening' : 'Listen in the room';
  $('listen-speaker').hidden = !listen.on;
  $('listen-lang').disabled = listen.on;
  renderSpeakerChips();
  renderMeetingPill();
}

$('listen-toggle').addEventListener('click', () => (listen.on ? stopListening('Stopped listening.') : startListening()));
try {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved) $('listen-lang').value = saved;
} catch {
  // private mode
}
$('listen-lang').addEventListener('change', () => {
  try {
    localStorage.setItem(LANG_KEY, $('listen-lang').value);
  } catch {
    // private mode
  }
});

// ---------------------------------------------------------------- transcript
function lineItem(line, partial) {
  const item = el('li');
  if (line.me) item.classList.add('me');
  if (partial) item.classList.add('partial');
  item.append(el('span', 't-time', partial ? '…' : line.time || ''));
  const text = el('span', 't-text');
  text.append(el('span', 't-speaker', line.speaker));
  text.append(document.createTextNode(line.text));
  item.append(text);
  return item;
}

function renderTranscript() {
  const list = $('transcript');
  const { lines, partials } = state.live;
  const items = lines.slice(-80).map((line) => lineItem(line, false));
  for (const partial of partials) items.push(lineItem(partial, true));
  if (!items.length) {
    items.push(el('li', 'transcript-empty', 'Nothing yet. Join a call with the extension running, or paste captions below.'));
  }
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  list.replaceChildren(...items);
  if (atBottom) list.scrollTop = list.scrollHeight;
  $('transcript-file').textContent = state.live.meeting.title || '';
}

// ---------------------------------------------------------------- the answer card
function renderAnswer(text) {
  const parsed = parseCard(text);
  if (parsed.fields) {
    // Captions mishear words: show the corrected question Claude answered.
    if (parsed.fields.heard) $('card-question').textContent = `Heard as: “${parsed.fields.heard.replace(/^["“]|["”]$/g, '')}”`;
    $('card-fields').hidden = false;
    $('card-raw').hidden = true;
    $('f-want').textContent = parsed.fields.want;
    $('field-want').hidden = !parsed.fields.want;
    $('f-say').textContent = parsed.fields.say;
    $('f-how').textContent = parsed.fields.how;
    $('f-push').textContent = parsed.fields.push;
    $('f-source').textContent = parsed.fields.source;
  } else if (parsed.raw) {
    $('card-fields').hidden = true;
    $('card-raw').hidden = false;
    $('card-raw').textContent = parsed.raw;
  }
  $('copy-say').hidden = !(parsed.fields?.say || parsed.raw);
  $('refine').hidden = $('copy-say').hidden;
}

let renderQueued = null;
function scheduleRender(text) {
  renderQueued = text;
  requestAnimationFrame(() => {
    if (renderQueued === null) return;
    renderAnswer(renderQueued);
    renderQueued = null;
  });
}

function describeTool({ name, detail }) {
  const file = String(detail || '').split(/[\\/]/).pop();
  if (name === 'Read') return file ? `Reading ${file}` : 'Reading a file';
  if (name === 'Grep') return 'Searching your notes and project';
  if (name === 'Glob') return 'Looking for files';
  if (name === 'Edit' || name === 'Write') return file ? `Updating ${file}` : 'Updating a file';
  return `Using ${name}`;
}

const firstSentence = (text) => text.trim().split(/(?<=[.!?])\s/)[0].slice(0, 90);

function startCard({ label, question }) {
  setCue('standby');
  $('card').setAttribute('aria-busy', 'true');
  $('card-who').textContent = label;
  $('card-question').textContent = question ?? '';
  $('card-activity').textContent = '';
  $('card-empty').hidden = true;
  $('card-error').hidden = true;
  $('card-raw').hidden = true;
  $('card-fields').hidden = false;
  for (const id of ['f-want', 'f-say', 'f-how', 'f-push', 'f-source']) $(id).textContent = '';
  $('field-want').hidden = false;
  $('card-meta').textContent = '';
  $('copy-say').hidden = true;
  $('refine').hidden = true;
  $('search-project').hidden = true;
  setRunning(true);
}

function finishCard({ durationMs, model, pass, canSearch }) {
  setCue('go');
  $('card').setAttribute('aria-busy', 'false');
  $('card-activity').textContent = '';
  const seconds = Number.isFinite(durationMs) ? `${(durationMs / 1000).toFixed(1)} s` : '';
  const how = state.ask.mode === 'auto' ? 'automatic' : '';
  const where = pass === 'deep' ? 'searched the project' : pass === 'quick' ? 'from your notes and briefs' : '';
  $('card-meta').textContent = [model || state.ask.model, seconds, where, how].filter(Boolean).join(', ');
  // A quick answer may miss what's only in the project files: offer the search.
  $('search-project').hidden = !(canSearch && state.lastAsk);
}

function showCardError(message) {
  setCue('error');
  $('card').setAttribute('aria-busy', 'false');
  $('card-empty').hidden = true;
  $('card-activity').textContent = '';
  if (!$('f-say').textContent) $('card-fields').hidden = true;
  $('card-error').textContent = message;
  $('card-error').hidden = false;
}

function stoppedCard() {
  setCue('stopped');
  $('card-activity').textContent = '';
  $('card').setAttribute('aria-busy', 'false');
}

function setRunning(running) {
  $('ask-button').disabled = running && state.ask.mode === 'manual';
  $('stop-button').hidden = !running;
}

function answerHandler() {
  let turnText = '';
  return (event, data) => {
    if (event === 'start') {
      state.ask.model = data.model || '';
      const notes = [data.project ? `Project: ${data.project}` : '', data.transcriptLines ? `${data.transcriptLines} transcript lines` : ''];
      $('card-meta').textContent = notes.filter(Boolean).join(', ');
    } else if (event === 'turn') {
      if (turnText.trim()) $('card-activity').textContent = firstSentence(turnText);
      turnText = '';
    } else if (event === 'text') {
      turnText += data.text || '';
      scheduleRender(turnText);
    } else if (event === 'tool') {
      $('card-activity').textContent = describeTool(data);
    } else if (event === 'deep') {
      // The quick answer didn't have it: the project search streams a new card.
      turnText = '';
      if (data.model) state.ask.model = data.model;
      $('card-activity').textContent = 'Not in your notes or briefs. Searching the project…';
    } else if (event === 'done') {
      renderQueued = null;
      renderAnswer(data.text || turnText);
      finishCard(data);
    } else if (event === 'error') {
      showCardError(data.message || 'Claude did not return an answer.');
    } else if (event === 'cancelled') {
      stoppedCard();
    }
  };
}

async function ask({ deep = false, again = null } = {}) {
  state.ask.controller?.abort();
  const question = again ? again.question : $('question').value.trim();
  const whoId = again ? again.who : $('who').value;
  const person = state.people.find((p) => p.id === whoId) ?? findPerson(whoId);
  const useTranscript = again ? again.useTranscript : $('use-transcript').checked;
  const hint = again ? again.hint : $('hint').value.trim();
  // A question copied from captions keeps its caption correction.
  const heard = again ? again.heard : Boolean(question) && question === state.heardQuestion;
  if (!question && !useTranscript) {
    showCardError('Type the question, or turn on "Use the transcript".');
    return;
  }
  state.lastAsk = { question, who: whoId, useTranscript, hint, heard };
  const controller = new AbortController();
  state.ask = { controller, mode: 'manual', model: '' };
  startCard({ label: person ? `${person.name} asked` : 'Answering', question: question ? `“${question}”` : 'The latest question in the transcript' });
  if (deep) $('card-activity').textContent = 'Searching the project…';
  else if (hint) $('card-activity').textContent = `Your angle: ${hint}`;
  try {
    await streamPost('/api/ask', { question, who: whoId, useTranscript, hint, heard, deep }, controller.signal, answerHandler());
  } catch (err) {
    if (err.name === 'AbortError') stoppedCard();
    else showCardError(err.message);
  } finally {
    if (state.ask.controller === controller) {
      state.ask = { controller: null, mode: null, model: state.ask.model };
      setRunning(false);
    }
  }
}

// Automatic answers arrive on the event stream while a question from the meeting is answered.
let autoHandle = null;
function onAutoAnswer(event, data) {
  if (state.ask.mode === 'manual') return; // a typed question always wins
  if (event === 'start') {
    state.ask = { controller: null, mode: 'auto', model: data.model };
    state.lastAuto = { question: data.question ?? '', who: data.who ?? '' };
    state.lastAsk = { question: data.question ?? '', who: data.who ?? '', useTranscript: true, hint: '', heard: true };
    startCard({ label: data.who ? `${data.who} asked` : 'Heard a question', question: data.question ? `“${data.question}”` : '' });
    autoHandle = answerHandler();
  }
  autoHandle?.(event, data);
  if (event === 'done' || event === 'error' || event === 'cancelled') {
    autoHandle = null;
    state.ask.mode = null;
    setRunning(false);
  }
}

$('ask-form').addEventListener('submit', (event) => {
  event.preventDefault();
  ask();
});
$('question').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    ask();
  }
});
$('who').addEventListener('change', renderPeople);

// Refine: ask the same question again with your angle. An automatic card's question is copied in first.
$('search-project').addEventListener('click', () => {
  if (state.lastAsk) ask({ deep: true, again: state.lastAsk });
});

$('refine').addEventListener('click', () => {
  if (state.lastAuto?.question && !$('question').value.trim()) {
    $('question').value = state.lastAuto.question;
    state.heardQuestion = state.lastAuto.question;
    const person = findPerson(state.lastAuto.who);
    if (person) $('who').value = person.id;
  }
  if ($('hint').value.trim()) {
    ask();
  } else {
    $('hint').focus();
    $('card-activity').textContent = 'Type your angle below, then press Enter.';
  }
});

// ---------------------------------------------------------------- talk share and the wrap-up nudge
function renderTalk() {
  const talk = state.live.talk;
  const node = $('talk-share');
  if (!talk || talk.myWords + talk.otherWords < 40) {
    node.hidden = true;
    return;
  }
  node.textContent = `You've said ${talk.myShare}% of the words. Longest stretch: ${talk.longestRun} words.`;
  node.hidden = false;
}

function renderNudge({ kind, words }) {
  const node = $('nudge');
  if (kind === 'wrap-up') {
    node.textContent = `Wrap up: about ${words} words without a pause. Land your point in one sentence, then ask "Does that answer it?"`;
    node.hidden = false;
  } else {
    node.hidden = true;
  }
}

function renderNotes() {
  const notes = state.live.notes ?? [];
  $('notes').replaceChildren(
    ...notes.slice(-12).map((note) => {
      const item = el('li');
      item.append(el('span', 't-time', note.time), el('span', '', note.text));
      return item;
    }),
  );
}

$('note-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('note-text').value.trim();
  if (!text) return;
  try {
    const { kept } = await postJson('/api/notes', { text, keep: $('note-keep').checked });
    $('note-text').value = '';
    $('note-status').textContent = kept ? 'Added, and kept in my-notes.md for future meetings.' : 'Added for this meeting.';
  } catch (err) {
    $('note-status').textContent = err.message;
  }
});
$('note-text').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('note-form').requestSubmit();
  }
});
$('stop-button').addEventListener('click', () => {
  if (state.ask.mode === 'manual') state.ask.controller?.abort();
  else postJson('/api/ask/stop').catch(() => {});
});
$('copy-say').addEventListener('click', async () => {
  const text = $('f-say').textContent || $('card-raw').textContent;
  try {
    await navigator.clipboard.writeText(text);
    $('copy-say').textContent = 'Copied';
  } catch {
    $('copy-say').textContent = 'Copy failed';
  }
  setTimeout(() => {
    $('copy-say').textContent = 'Copy answer';
  }, 1600);
});
$('auto-answer').addEventListener('change', async () => {
  try {
    const { settings } = await postJson('/api/settings', { autoAnswer: $('auto-answer').checked });
    state.settings = settings;
    renderSettings();
  } catch (err) {
    $('auto-answer').checked = !$('auto-answer').checked;
    showCardError(err.message);
  }
});

$('read-room').addEventListener('click', async () => {
  $('read-status').textContent = 'Reading the room…';
  try {
    await postJson('/api/insights');
  } catch (err) {
    $('read-status').textContent = err.message;
  }
});

$('new-meeting').addEventListener('click', async () => {
  if (state.live.meeting.lines && !window.confirm('Start a new meeting? The current transcript is saved in transcripts/.')) return;
  try {
    await postJson('/api/meeting/new', { title: '' });
  } catch (err) {
    $('add-status').textContent = err.message;
  }
});

$('end-debrief').addEventListener('click', () => {
  if (!state.live.meeting.lines) {
    showTab('debrief');
    return;
  }
  if (!window.confirm('End this meeting and debrief it now? The transcript is saved and Claude writes the debrief.')) return;
  showTab('debrief');
  runTask('debrief', {});
});

$('add-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('add-status').textContent = '';
  try {
    const { added } = await postJson('/api/transcript', { text: $('add-text').value, speaker: $('add-speaker').value });
    $('add-text').value = '';
    $('add-status').textContent = `Added ${added} line${added === 1 ? '' : 's'}.`;
  } catch (err) {
    $('add-status').textContent = err.message;
  }
});

document.addEventListener('keydown', (event) => {
  const typing = event.target.closest?.('input, textarea, select');
  if (event.key === '/' && !typing && !$('panel-live').hidden) {
    event.preventDefault();
    $('question').focus();
  } else if (event.key === 'Escape' && state.ask.mode) {
    $('stop-button').click();
  }
});

// ---------------------------------------------------------------- markdown for briefs and debriefs
function appendInline(parent, text) {
  for (const part of String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
    if (!part) continue;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) parent.append(el('strong', '', part.slice(2, -2)));
    else if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) parent.append(el('code', '', part.slice(1, -1)));
    else parent.append(document.createTextNode(part));
  }
}

function renderMarkdown(container, markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
  let list = null;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      list = null;
      i += 1;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      list = null;
      const node = el(`h${Math.min(4, heading[1].length + 1)}`);
      appendInline(node, heading[2]);
      container.append(node);
      i += 1;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      list = null;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(lines[i]);
        i += 1;
      }
      const table = el('table');
      const head = el('tr');
      for (const cell of cells(rows[0])) {
        const th = el('th');
        appendInline(th, cell);
        head.append(th);
      }
      const thead = el('thead');
      thead.append(head);
      const tbody = el('tbody');
      for (const row of rows.slice(2)) {
        const tr = el('tr');
        for (const cell of cells(row)) {
          const td = el('td');
          appendInline(td, cell);
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(thead, tbody);
      const wrap = el('div', 'table-wrap');
      wrap.append(table);
      container.append(wrap);
      continue;
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = el(tag);
        container.append(list);
      }
      const item = el('li');
      appendInline(item, (bullet ?? numbered)[1]);
      list.append(item);
      i += 1;
      continue;
    }
    list = null;
    if (/^>\s?/.test(line)) {
      const quote = el('blockquote');
      appendInline(quote, line.replace(/^>\s?/, ''));
      container.append(quote);
      i += 1;
      continue;
    }
    if (/^-{3,}\s*$/.test(line)) {
      container.append(el('hr'));
      i += 1;
      continue;
    }
    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*[-*]\s|\s*\d+[.)]\s|>|\s*\|)/.test(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    const p = el('p');
    appendInline(p, paragraph.join(' '));
    container.append(p);
  }
}

// ---------------------------------------------------------------- prep and debrief
const TASK_UI = {
  prep: { output: 'prep-output', run: ['prep-run'], stop: 'prep-stop', doing: 'Writing the brief', done: 'Brief ready', match: /brief/i },
  debrief: { output: 'debrief-output', run: ['debrief-live', 'debrief-file-run'], stop: 'debrief-stop', doing: 'Debriefing', done: 'Debrief ready', match: /debrief/i },
};

function setTaskRunning(kind, running) {
  const ui = TASK_UI[kind];
  for (const id of ui.run) $(id).disabled = running;
  $(ui.stop).hidden = !running;
}

async function runTask(kind, body) {
  if (state.task.controller) return;
  const ui = TASK_UI[kind];
  const controller = new AbortController();
  state.task = { controller, kind };
  const out = $(ui.output);
  out.setAttribute('aria-busy', 'true');
  const status = el('p', 'doc-status', `${ui.doing}…`);
  const activity = el('p', 'hint');
  const stream = el('div', 'doc-stream');
  out.replaceChildren(status, activity, stream);
  setTaskRunning(kind, true);
  let turnText = '';
  let finished = null;
  let failed = null;
  let cancelled = false;
  const started = Date.now();
  try {
    await streamPost(`/api/${kind}`, body, controller.signal, (event, data) => {
      if (event === 'start') {
        status.textContent = `${ui.doing} with ${data.model}${data.project ? `, reading ${data.project}` : ''}…`;
        if (data.file) activity.textContent = `Transcript: ${data.file}`;
      } else if (event === 'turn') {
        if (turnText.trim()) turnText += '\n\n';
      } else if (event === 'text') {
        turnText += data.text || '';
        stream.textContent = turnText.slice(-3000);
      } else if (event === 'tool') {
        activity.textContent = describeTool(data);
      } else if (event === 'done') {
        finished = data;
      } else if (event === 'error') {
        failed = data;
      } else if (event === 'cancelled') {
        cancelled = true;
      }
    });
    if (failed) throw new Error(failed.message);
    if (cancelled || !finished) {
      status.textContent = 'Stopped.';
    } else {
      const changed = finished.changed ?? [];
      const docFile = changed.find((file) => file.startsWith('meetings/') && file.endsWith('.md') && ui.match.test(file)) ?? changed.find((file) => file.startsWith('meetings/') && file.endsWith('.md'));
      const body = el('div', 'doc-body');
      if (docFile) {
        const file = await getJson(`/api/file?path=${encodeURIComponent(docFile)}`);
        renderMarkdown(body, file.text);
      } else {
        renderMarkdown(body, finished.text || '');
      }
      status.textContent = `${ui.done} in ${((Date.now() - started) / 1000).toFixed(0)} s${docFile ? `: ${docFile}` : ''}`;
      const files = el('p', 'doc-files', changed.length ? `Updated in your workspace: ${changed.join(', ')}` : 'No files were changed.');
      out.replaceChildren(status, body, files);
    }
  } catch (err) {
    if (err.name === 'AbortError') status.textContent = 'Stopped.';
    else {
      status.textContent = 'Problem';
      out.append(el('p', 'card-error', err.message));
    }
  } finally {
    state.task = { controller: null, kind: null };
    setTaskRunning(kind, false);
    out.setAttribute('aria-busy', 'false');
    if (kind === 'debrief') refreshState().then(renderDebrief, () => {});
    renderMeetingPill();
  }
}

function renderPrepPeople() {
  if (!state.prepPicked) state.prepPicked = new Set(state.room);
  $('prep-people').replaceChildren(
    ...state.people.map((person) => {
      const chip = el('button', 'chip', person.name);
      chip.type = 'button';
      chip.dataset.stance = stanceKey(person.stance);
      chip.setAttribute('aria-pressed', String(state.prepPicked.has(person.id)));
      chip.addEventListener('click', () => {
        if (state.prepPicked.has(person.id)) state.prepPicked.delete(person.id);
        else state.prepPicked.add(person.id);
        renderPrepPeople();
      });
      return chip;
    }),
  );
  if (!state.people.length) $('prep-people').replaceChildren(el('p', 'empty-note', 'No profiles yet. Name the attendees in the description instead.'));
}

$('prep-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const attendees = state.people.filter((person) => state.prepPicked?.has(person.id)).map((person) => person.name);
  runTask('prep', { details: $('prep-details').value, attendees });
});
$('prep-stop').addEventListener('click', () => state.task.controller?.abort());
$('debrief-stop').addEventListener('click', () => state.task.controller?.abort());
$('debrief-live').addEventListener('click', () => runTask('debrief', {}));
$('debrief-file-run').addEventListener('click', () => {
  if ($('debrief-file').value) runTask('debrief', { file: $('debrief-file').value });
});

function renderDebrief() {
  const select = $('debrief-file');
  const current = select.value;
  const options = state.transcripts.map((entry) => {
    const option = el('option', '', `${entry.file.replace(/^transcripts\//, '')} (${Math.max(1, Math.round(entry.size / 1024))} KB)`);
    option.value = entry.file;
    return option;
  });
  if (!options.length) {
    const option = el('option', '', 'No saved transcripts yet');
    option.value = '';
    options.push(option);
  }
  select.replaceChildren(...options);
  if (state.transcripts.some((entry) => entry.file === current)) select.value = current;
  $('debrief-file-run').disabled = !state.transcripts.length || Boolean(state.task.controller);
  renderMeetingPill();
}

// ---------------------------------------------------------------- settings
function fillModelSelect(id, value) {
  const select = $(id);
  const choices = MODELS.includes(value) || !value ? MODELS : [...MODELS, value];
  select.replaceChildren(...choices.map((model) => Object.assign(el('option', '', model), { value: model })));
  select.value = value || 'haiku';
}

function renderSettings() {
  const s = state.settings;
  $('set-me').value = s.me ?? '';
  $('set-aliases').value = (s.meAliases ?? []).join(', ');
  $('set-auto').checked = Boolean(s.autoAnswer);
  $('auto-answer').checked = Boolean(s.autoAnswer);
  $('set-insights').checked = s.liveInsights !== false;
  $('set-every').value = s.insightsEverySeconds ?? 75;
  $('set-speed').value = s.speed ?? 'balanced';
  for (const key of ['ask', 'insights', 'prep', 'debrief', 'digest']) fillModelSelect(`model-${key}`, s.models?.[key]);
}

let projectsLoaded = false;
async function loadProjects() {
  if (projectsLoaded) return;
  projectsLoaded = true;
  $('project-select').replaceChildren(Object.assign(el('option', '', 'Loading your projects…'), { value: '' }));
  try {
    const { projects } = await getJson('/api/projects');
    state.projects = projects;
    const options = projects.map((project) => {
      const option = el('option', '', `${project.name}, ${project.display ?? project.path}${project.hasClaudeMd ? '' : ' (no CLAUDE.md)'}`);
      option.value = project.path;
      return option;
    });
    if (!options.length) options.push(Object.assign(el('option', '', 'No Claude Code projects found'), { value: '' }));
    $('project-select').replaceChildren(...options);
    if (state.project) $('project-select').value = state.project.path;
  } catch (err) {
    projectsLoaded = false;
    $('project-status').textContent = err.message;
  }
}

async function connectProject(path) {
  $('project-status').textContent = path ? 'Connecting…' : 'Disconnecting…';
  try {
    const { project } = await postJson('/api/project', { path });
    state.project = project;
    await refreshState();
    renderProjectPill();
    $('project-status').textContent = project ? `Connected to ${project.name}.` : 'Disconnected.';
  } catch (err) {
    $('project-status').textContent = err.message;
  }
}

$('project-connect').addEventListener('click', () => {
  if ($('project-select').value) connectProject($('project-select').value);
});
$('project-path-connect').addEventListener('click', () => {
  if ($('project-path').value.trim()) connectProject($('project-path').value.trim());
});
$('project-disconnect').addEventListener('click', () => connectProject(''));

async function buildBrief() {
  if (state.task.controller) return;
  const controller = new AbortController();
  state.task = { controller, kind: 'digest' };
  $('brief-build').disabled = true;
  $('brief-stop').hidden = false;
  const status = $('brief-status');
  status.textContent = 'Reading your recent Claude Code conversations…';
  const started = Date.now();
  let result = null;
  try {
    await streamPost('/api/project/digest', {}, controller.signal, (event, data) => {
      if (event === 'start') status.textContent = `Building with ${data.model} from the project and ${data.sessions ?? 0} recent sessions…`;
      else if (event === 'tool') status.textContent = `${describeTool(data)}… (${Math.round((Date.now() - started) / 1000)} s)`;
      else if (event === 'done' || event === 'error' || event === 'cancelled') result = { event, data };
    });
    if (result?.event === 'error') throw new Error(result.data.message);
    status.textContent = result?.event === 'done' ? `Brief ready in ${Math.round((Date.now() - started) / 1000)} s.` : 'Stopped.';
  } catch (err) {
    status.textContent = err.name === 'AbortError' ? 'Stopped.' : `Problem: ${err.message}`;
  } finally {
    state.task = { controller: null, kind: null };
    $('brief-stop').hidden = true;
    const keep = status.textContent;
    await refreshState().catch(() => {});
    renderProjectPill();
    if (!/ready/.test(keep)) status.textContent = keep;
  }
}
$('brief-build').addEventListener('click', buildBrief);
$('brief-stop').addEventListener('click', () => state.task.controller?.abort());

$('settings-save').addEventListener('click', async () => {
  $('settings-status').textContent = 'Saving…';
  try {
    const { settings } = await postJson('/api/settings', {
      me: $('set-me').value,
      meAliases: $('set-aliases').value.split(',').map((alias) => alias.trim()).filter(Boolean),
      autoAnswer: $('set-auto').checked,
      liveInsights: $('set-insights').checked,
      insightsEverySeconds: Number($('set-every').value),
      speed: $('set-speed').value,
      models: Object.fromEntries(['ask', 'insights', 'prep', 'debrief', 'digest'].map((key) => [key, $(`model-${key}`).value])),
    });
    state.settings = settings;
    state.me = settings.me;
    renderSettings();
    renderProjectPill();
    $('settings-status').textContent = 'Saved.';
  } catch (err) {
    $('settings-status').textContent = err.message;
  }
});

async function recheckClaude(button) {
  button.disabled = true;
  try {
    const data = await getJson('/api/state?recheck=1');
    state.claude = data.claude;
    showClaudeStatus();
  } catch (err) {
    $('banner-text').textContent = err.message;
  } finally {
    button.disabled = false;
  }
}
$('recheck').addEventListener('click', () => recheckClaude($('recheck')));
$('claude-recheck').addEventListener('click', () => recheckClaude($('claude-recheck')));

// ---------------------------------------------------------------- live events
function connectEvents() {
  const source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  const on = (name, handler) =>
    source.addEventListener(name, (event) => {
      let data = {};
      try {
        data = JSON.parse(event.data);
      } catch {
        data = {};
      }
      handler(data);
    });

  on('status', (data) => {
    state.live.meeting = { ...state.live.meeting, ...data.meeting };
    state.live.extension = data.extension;
    state.live.room = data.room ?? null;
    renderMeetingPill();
  });
  on('transcript', (data) => {
    state.live.lines.push(...data.lines);
    if (state.live.lines.length > 400) state.live.lines.splice(0, state.live.lines.length - 400);
    state.live.partials = data.partials;
    state.live.meeting.lines = (state.live.meeting.lines ?? 0) + data.lines.length;
    for (const line of [...data.lines, ...data.partials]) noteSpeaker(line.speaker, line.me);
    if (data.talk) state.live.talk = data.talk;
    renderTranscript();
    renderRoom();
    renderTalk();
    renderMeetingPill();
  });
  on('meeting', (data) => {
    state.live.lines = [];
    state.live.partials = [];
    state.live.insights = null;
    state.live.notes = [];
    state.live.talk = data.status.talk ?? null;
    renderNotes();
    renderTalk();
    renderNudge({ kind: 'clear' });
    state.live.meeting = data.status.meeting;
    state.live.extension = data.status.extension;
    state.live.room = data.status.room ?? null;
    state.newcomers.clear();
    state.prepPicked = null;
    if (data.archived) $('add-status').textContent = `Saved the previous meeting to ${data.archived}.`;
    renderTranscript();
    renderAllPeople();
    renderMeetingPill();
    refreshState().then(renderDebrief, () => {});
  });
  on('notes', (data) => {
    state.live.notes = data.notes;
    renderNotes();
  });
  on('insights-start', () => {
    $('read-status').textContent = 'Reading the room…';
  });
  on('insights', (data) => {
    state.live.insights = data;
    $('read-status').textContent = `Room read at ${timeOf(data.at)}.${data.summary ? ` ${data.summary}` : ''}`;
    renderPeople();
    renderCoach();
  });
  on('insights-error', (data) => {
    $('read-status').textContent = `Live read failed: ${data.message}`;
  });
  for (const name of ['start', 'turn', 'text', 'tool', 'deep', 'done', 'error', 'cancelled']) on(`ask-${name}`, (data) => onAutoAnswer(name, data));
  on('nudge', (data) => renderNudge(data));
  on('people-changed', () => {
    refreshPeople().then(renderAllPeople, () => {});
  });
  on('settings', (data) => {
    state.settings = data;
    renderSettings();
  });
  source.addEventListener('error', () => {
    if (source.readyState === EventSource.CLOSED) {
      state.claude = { ok: false, message: 'Lost the connection to the cue card server. Restart it if needed, then reload this page' };
      showClaudeStatus();
    }
  });
}

// ---------------------------------------------------------------- start
async function refreshPeople() {
  const data = await getJson('/api/state');
  state.people = data.stakeholders;
  return data;
}

async function refreshState() {
  const data = await getJson('/api/state');
  state.people = data.stakeholders;
  state.me = data.me;
  state.workspace = data.workspace;
  state.workspacePath = data.workspacePath;
  state.settings = data.settings;
  state.project = data.project;
  state.brief = data.brief;
  state.claude = data.claude;
  state.transcripts = data.transcripts;
  state.live = { ...state.live, ...data.live };
  return data;
}

async function start() {
  try {
    await refreshState();
    loadRoom();
    for (const line of [...state.live.lines, ...state.live.partials]) noteSpeaker(line.speaker, line.me);
    renderAllPeople();
    renderTranscript();
    renderNotes();
    renderTalk();
    renderSettings();
    renderProjectPill();
    renderMeetingPill();
    renderDebrief();
    showClaudeStatus();
    setCue('idle');
    connectEvents();
  } catch (err) {
    showCardError(`Can't reach the cue card server. Is it still running?\n${err.message}`);
  }
  showTab(location.hash.slice(1));
}

start();
