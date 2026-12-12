const DEFAULT_SERVER = 'http://127.0.0.1:4317';
const $ = (id) => document.getElementById(id);

async function serverUrl() {
  const { serverUrl: saved } = await chrome.storage.local.get('serverUrl');
  return String(saved || DEFAULT_SERVER).replace(/\/+$/, '');
}

function setRow(dotId, textId, state, text) {
  $(dotId).dataset.state = state;
  $(textId).textContent = text;
}

async function checkServer() {
  const url = await serverUrl();
  $('server-url').value = url;
  try {
    const res = await fetch(`${url}/api/ping`);
    const data = await res.json();
    const project = data.project ? `, project ${data.project}` : '';
    setRow('server-dot', 'server-text', 'ok', `Cue card running: workspace ${data.workspace}${project}`);
  } catch {
    setRow('server-dot', 'server-text', 'error', 'Cue card not running. Start it: stakeholder-copilot serve');
  }
}

async function checkTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const key = `tab:${tab?.id}`;
  const status = tab ? (await chrome.storage.session.get(key))[key] : null;
  const hint = $('tab-hint');
  hint.textContent = '';
  if (!status) {
    setRow('tab-dot', 'tab-text', 'idle', 'Not a meeting tab. Open Google Meet or Teams (web) here.');
    return;
  }
  const app = status.platform === 'teams' ? 'Teams' : 'Google Meet';
  if (!status.ok) {
    setRow('tab-dot', 'tab-text', 'error', `${app}: can't reach the cue card.`);
    hint.textContent = status.error || '';
  } else if (!status.inMeeting) {
    setRow('tab-dot', 'tab-text', 'idle', `${app}: not in a meeting yet.`);
  } else if (!status.captionsOn) {
    setRow('tab-dot', 'tab-text', 'warn', `${app}: in a meeting, captions are off.`);
    hint.textContent =
      status.platform === 'teams'
        ? 'Turn on live captions: More, then Language and speech, then Show live captions.'
        : 'Turn on captions with the CC button, or press C.';
  } else {
    setRow('tab-dot', 'tab-text', 'ok', `${app}: sending captions (${status.lines} lines).`);
  }
}

$('open').addEventListener('click', async () => {
  chrome.tabs.create({ url: `${await serverUrl()}/` });
});

$('server-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = $('server-url').value.trim() || DEFAULT_SERVER;
  await chrome.storage.local.set({ serverUrl: value });
  checkServer();
});

checkServer();
checkTab();
