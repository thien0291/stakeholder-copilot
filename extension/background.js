// Forwards captions from the Meet/Teams tabs to the cue card running on this computer.
// The service worker has host permission for 127.0.0.1, so no CORS setup is needed on the server.

const DEFAULT_SERVER = 'http://127.0.0.1:4317';
let retryQueue = []; // final lines kept while the cue card is unreachable

async function serverUrl() {
  const { serverUrl: saved } = await chrome.storage.local.get('serverUrl');
  return String(saved || DEFAULT_SERVER).replace(/\/+$/, '');
}

async function saveTabStatus(tabId, patch, addLines = 0) {
  if (tabId === undefined) return;
  const key = `tab:${tabId}`;
  const current = (await chrome.storage.session.get(key))[key] ?? { lines: 0 };
  const next = { ...current, ...patch, lines: (current.lines ?? 0) + addLines, at: Date.now() };
  await chrome.storage.session.set({ [key]: next });
  const text = !next.ok ? 'OFF' : next.captionsOn ? 'ON' : next.inMeeting ? 'CC?' : '';
  const color = !next.ok ? '#c62828' : next.captionsOn ? '#2e7d32' : '#b26a00';
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch {
    // the tab may have closed
  }
}

async function forward(payload, tabId) {
  const events = [...retryQueue, ...(Array.isArray(payload.events) ? payload.events : [])].slice(-400);
  const finals = events.filter((event) => event.final).length;
  const summary = {
    platform: payload.platform,
    title: payload.title,
    inMeeting: Boolean(payload.inMeeting),
    captionsOn: Boolean(payload.captionsOn),
  };
  try {
    const res = await fetch(`${await serverUrl()}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, events }),
    });
    if (!res.ok) throw new Error(`The cue card answered ${res.status}.`);
    retryQueue = [];
    await saveTabStatus(tabId, { ...summary, ok: true, error: '' }, finals);
    return { ok: true };
  } catch (err) {
    retryQueue = events.filter((event) => event.final).slice(-400);
    const error = err instanceof TypeError ? 'The cue card is not running. Start it with: stakeholder-copilot serve' : err.message;
    await saveTabStatus(tabId, { ...summary, ok: false, error });
    return { ok: false, error };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'captions' && message.payload) {
    forward(message.payload, sender.tab?.id).then(sendResponse);
    return true; // async response
  }
  return false;
});
