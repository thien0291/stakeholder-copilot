// Cue card front end. Plain JavaScript, no build step, no dependencies.
// All text from the server or Claude is inserted with textContent (never innerHTML).

const token = document.querySelector('meta[name="copilot-token"]')?.content ?? '';
const $ = (id) => document.getElementById(id);

const els = {
  cueLight: $('cue-light'),
  cueWord: $('cue-word'),
  workspace: $('workspace-name'),
  banner: $('banner'),
  bannerText: $('banner-text'),
  recheck: $('recheck'),
  roomChips: $('room-chips'),
  card: $('card'),
  cardWho: $('card-who'),
  cardQuestion: $('card-question'),
  cardActivity: $('card-activity'),
  cardEmpty: $('card-empty'),
  cardFields: $('card-fields'),
  say: $('f-say'),
  why: $('f-why'),
  push: $('f-push'),
  source: $('f-source'),
  cardRaw: $('card-raw'),
  cardError: $('card-error'),
  cardMeta: $('card-meta'),
  copy: $('copy-say'),
  form: $('ask-form'),
  question: $('question'),
  who: $('who'),
  useTranscript: $('use-transcript'),
  askButton: $('ask-button'),
  stopButton: $('stop-button'),
  people: $('people'),
  peopleNote: $('people-note'),
  transcript: $('transcript'),
  transcriptFile: $('transcript-file'),
  addForm: $('add-form'),
  addSpeaker: $('add-speaker'),
  addText: $('add-text'),
  addStatus: $('add-status'),
};

const state = {
  people: [],
  room: new Set(),
  me: 'Me',
  workspace: '',
  controller: null,
  transcriptKey: '',
  model: '',
};

const CUE_WORDS = { idle: 'Standing by', standby: 'Thinking', go: 'Ready', error: 'Problem', stopped: 'Stopped' };
const STANCES = new Set(['supportive', 'neutral', 'skeptical']);

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const stanceKey = (stance) => (STANCES.has(String(stance).toLowerCase()) ? String(stance).toLowerCase() : 'unknown');
const firstName = (name) => String(name).split(/\s+/)[0] || name;

// ---------------------------------------------------------------- server calls
async function api(path, { method = 'GET', body, signal } = {}) {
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

// ---------------------------------------------------------------- status
function setCue(kind, word) {
  els.cueLight.dataset.state = kind === 'stopped' ? 'idle' : kind;
  els.cueWord.textContent = word ?? CUE_WORDS[kind] ?? '';
  els.card.dataset.state = kind;
}

function showClaudeStatus(claude) {
  if (!claude || claude.ok) {
    els.banner.hidden = true;
    return;
  }
  const message = String(claude.message || 'unknown problem').replace(/\.$/, '');
  const hint = /auth login/.test(message) ? '' : '\nIn a terminal, run: claude auth login';
  els.bannerText.textContent = `Claude Code isn't ready: ${message}.${hint}\nThen press Check again.`;
  els.banner.hidden = false;
}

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

function renderRoom() {
  if (!state.people.length) {
    els.roomChips.replaceChildren(el('p', 'empty-note', 'No profiles yet. Copy stakeholders/_template.md to add people.'));
    return;
  }
  els.roomChips.replaceChildren(
    ...state.people.map((person) => {
      const chip = el('button', 'chip', firstName(person.name));
      chip.type = 'button';
      chip.dataset.stance = stanceKey(person.stance);
      chip.title = person.role ? `${person.name}, ${person.role}` : person.name;
      chip.setAttribute('aria-pressed', String(state.room.has(person.id)));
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

function renderWho() {
  const current = els.who.value;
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
  els.who.replaceChildren(...nodes);
  els.who.value = state.people.some((person) => person.id === current) ? current : '';
  renderPeople();
}

function personRow(key, value) {
  if (!value) return null;
  const row = el('span', 'person-row');
  row.append(el('span', 'person-key', key), el('span', 'person-value', value));
  return row;
}

function renderPeople() {
  const inRoom = peopleInRoom();
  const list = inRoom.length ? inRoom : state.people;
  els.peopleNote.textContent = state.people.length && !inRoom.length ? 'Mark who is in the room above to focus this list.' : '';
  els.people.replaceChildren(
    ...list.map((person) => {
      const card = el('button', 'person');
      card.type = 'button';
      card.dataset.stance = stanceKey(person.stance);
      card.setAttribute('aria-pressed', String(els.who.value === person.id));
      card.setAttribute('aria-label', `${person.name}: choose as the person asking`);
      const top = el('span', 'person-top');
      top.append(el('span', 'person-name', person.name));
      if (person.role) top.append(el('span', 'person-role', person.role));
      top.append(el('span', 'person-stance', stanceKey(person.stance)));
      const wants = [person.detailLevel, person.preferredFormat].filter(Boolean).join(': ');
      card.append(
        ...[
          top,
          personRow('Cares about', person.caresAbout.join(', ')),
          personRow('Wants', wants),
          personRow('Answer by', person.howToAnswer[0]),
          personRow('Open concern', person.openConcerns[0]),
        ].filter(Boolean),
      );
      card.addEventListener('click', () => {
        els.who.value = person.id;
        renderPeople();
        els.question.focus();
      });
      return card;
    }),
  );
}

// ---------------------------------------------------------------- transcript
function renderTranscript(transcript) {
  const key = JSON.stringify(transcript);
  if (key === state.transcriptKey) return;
  state.transcriptKey = key;
  els.transcriptFile.textContent = transcript.file || '';
  if (!transcript.lines.length) {
    const empty = el(
      'li',
      'transcript-empty',
      transcript.exists
        ? 'The transcript is empty.'
        : `No live transcript yet. Paste captions below, or let your notetaker write to ${transcript.file}.`,
    );
    els.transcript.replaceChildren(empty);
    return;
  }
  els.transcript.replaceChildren(
    ...transcript.lines.map((line) => {
      const item = el('li');
      if (line.speaker && line.speaker.toLowerCase() === state.me.toLowerCase()) item.classList.add('me');
      item.append(el('span', 't-time', line.time || ''));
      const text = el('span', 't-text');
      if (line.speaker) text.append(el('span', 't-speaker', line.speaker));
      text.append(document.createTextNode(line.text));
      item.append(text);
      return item;
    }),
  );
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

async function refreshTranscript() {
  if (document.hidden) return;
  try {
    renderTranscript(await getJson('/api/transcript?lines=12'));
  } catch {
    // the server may be restarting; try again on the next tick
  }
}

// ---------------------------------------------------------------- the answer card
const LABELS = { say: 'say', 'why it lands': 'why', 'if they push': 'push', source: 'source' };
const LABEL_LINE = /^\s*(?:[-*]\s+)?\**\s*(say|why it lands|if they push|source)\s*\**\s*:\s*\**\s*(.*)$/i;

/** Split Claude's answer into the four card fields. Falls back to raw text. */
function parseCard(text) {
  const fields = { say: '', why: '', push: '', source: '' };
  let current = null;
  let found = false;
  for (const line of String(text).split(/\r?\n/)) {
    const match = LABEL_LINE.exec(line);
    if (match) {
      current = LABELS[match[1].toLowerCase()];
      fields[current] = match[2];
      found = true;
    } else if (current && line.trim()) {
      fields[current] = `${fields[current]} ${line.trim()}`;
    }
  }
  const clean = (value) => value.replace(/\*\*/g, '').trim();
  return found ? { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, clean(v)])) } : { raw: String(text).trim() };
}

function renderAnswer(text) {
  const parsed = parseCard(text);
  if (parsed.fields) {
    els.cardFields.hidden = false;
    els.cardRaw.hidden = true;
    els.say.textContent = parsed.fields.say;
    els.why.textContent = parsed.fields.why;
    els.push.textContent = parsed.fields.push;
    els.source.textContent = parsed.fields.source;
  } else if (parsed.raw) {
    els.cardFields.hidden = true;
    els.cardRaw.hidden = false;
    els.cardRaw.textContent = parsed.raw;
  }
  els.copy.hidden = !(parsed.fields?.say || parsed.raw);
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
  if (name === 'Grep') return 'Searching your notes';
  if (name === 'Glob') return 'Looking for files';
  return `Using ${name}`;
}

function startCard({ question, person }) {
  setCue('standby');
  els.card.setAttribute('aria-busy', 'true');
  els.cardWho.textContent = person ? `${person.name} asked` : 'Answering';
  els.cardQuestion.textContent = question ? `“${question}”` : 'The latest question in the transcript';
  els.cardActivity.textContent = '';
  els.cardEmpty.hidden = true;
  els.cardError.hidden = true;
  els.cardRaw.hidden = true;
  els.cardFields.hidden = false;
  for (const field of [els.say, els.why, els.push, els.source]) field.textContent = '';
  els.cardMeta.textContent = '';
  els.copy.hidden = true;
  setRunning(true);
}

function finishCard({ durationMs }) {
  setCue('go');
  els.card.setAttribute('aria-busy', 'false');
  els.cardActivity.textContent = '';
  const seconds = Number.isFinite(durationMs) ? `${(durationMs / 1000).toFixed(1)} s` : '';
  els.cardMeta.textContent = [state.model, seconds].filter(Boolean).join(', ');
}

function showCardError(message) {
  setCue('error');
  els.card.setAttribute('aria-busy', 'false');
  els.cardEmpty.hidden = true;
  els.cardActivity.textContent = '';
  if (!els.say.textContent) els.cardFields.hidden = true;
  els.cardError.textContent = message;
  els.cardError.hidden = false;
}

function setRunning(running) {
  els.askButton.disabled = running;
  els.stopButton.hidden = !running;
}

async function ask() {
  state.controller?.abort();
  const question = els.question.value.trim();
  const whoId = els.who.value;
  const person = state.people.find((p) => p.id === whoId) ?? null;
  const useTranscript = els.useTranscript.checked;
  if (!question && !useTranscript) {
    showCardError('Type the question, or turn on "Use the transcript".');
    return;
  }
  const controller = new AbortController();
  state.controller = controller;
  startCard({ question, person });
  let turnText = '';
  try {
    const res = await api('/api/ask', { method: 'POST', body: { question, who: whoId, useTranscript }, signal: controller.signal });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `The server answered ${res.status}.`);
    }
    await readServerEvents(res.body, (event, data) => {
      if (event === 'start') {
        state.model = data.model || '';
        els.cardMeta.textContent = data.transcriptLines ? `Read ${data.transcriptLines} transcript lines` : '';
      } else if (event === 'turn') {
        if (turnText.trim()) els.cardActivity.textContent = turnText.trim().split(/(?<=[.!?])\s/)[0].slice(0, 90);
        turnText = '';
      } else if (event === 'text') {
        turnText += data.text || '';
        scheduleRender(turnText);
      } else if (event === 'tool') {
        els.cardActivity.textContent = describeTool(data);
      } else if (event === 'done') {
        renderQueued = null;
        renderAnswer(data.text || turnText);
        finishCard(data);
      } else if (event === 'error') {
        showCardError(data.message || 'Claude did not return an answer.');
      } else if (event === 'cancelled') {
        setCue('stopped');
      }
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      setCue('stopped');
      els.cardActivity.textContent = '';
      els.card.setAttribute('aria-busy', 'false');
    } else {
      showCardError(err.message);
    }
  } finally {
    if (state.controller === controller) {
      state.controller = null;
      setRunning(false);
    }
  }
}

// ---------------------------------------------------------------- events
els.form.addEventListener('submit', (event) => {
  event.preventDefault();
  ask();
});

els.question.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    ask();
  }
});

els.who.addEventListener('change', renderPeople);
els.stopButton.addEventListener('click', () => state.controller?.abort());

els.copy.addEventListener('click', async () => {
  const text = els.say.textContent || els.cardRaw.textContent;
  try {
    await navigator.clipboard.writeText(text);
    els.copy.textContent = 'Copied';
  } catch {
    els.copy.textContent = 'Copy failed';
  }
  setTimeout(() => {
    els.copy.textContent = 'Copy answer';
  }, 1600);
});

els.recheck.addEventListener('click', async () => {
  els.recheck.disabled = true;
  try {
    const data = await getJson('/api/state?recheck=1');
    showClaudeStatus(data.claude);
  } catch (err) {
    els.bannerText.textContent = err.message;
  } finally {
    els.recheck.disabled = false;
  }
});

els.addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.addStatus.textContent = '';
  try {
    const res = await api('/api/transcript', { method: 'POST', body: { text: els.addText.value, speaker: els.addSpeaker.value } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    els.addText.value = '';
    els.addStatus.textContent = `Added ${data.added} line${data.added === 1 ? '' : 's'}.`;
    refreshTranscript();
  } catch (err) {
    els.addStatus.textContent = err.message;
  }
});

document.addEventListener('keydown', (event) => {
  const typing = event.target.closest?.('input, textarea, select');
  if (event.key === '/' && !typing) {
    event.preventDefault();
    els.question.focus();
  } else if (event.key === 'Escape' && state.controller) {
    state.controller.abort();
  } else if (event.altKey && /^[1-9]$/.test(event.key)) {
    const person = peopleInRoom()[Number(event.key) - 1];
    if (person) {
      event.preventDefault();
      els.who.value = person.id;
      renderPeople();
    }
  }
});

// ---------------------------------------------------------------- start
async function start() {
  try {
    const data = await getJson('/api/state');
    state.people = data.stakeholders;
    state.me = data.me;
    state.workspace = data.workspace;
    els.workspace.textContent = `Workspace: ${data.workspace}`;
    loadRoom();
    renderRoom();
    renderWho();
    renderTranscript(data.transcript);
    showClaudeStatus(data.claude);
    setCue('idle');
  } catch (err) {
    showCardError(`Can't reach the cue card server. Is it still running?\n${err.message}`);
  }
  setInterval(refreshTranscript, 2000);
  document.addEventListener('visibilitychange', refreshTranscript);
}

start();
