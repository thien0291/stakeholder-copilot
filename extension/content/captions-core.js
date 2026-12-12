/*
 * Shared by the Google Meet and Microsoft Teams content scripts (and by the tests).
 * A classic script on purpose: content scripts can't use ES module imports.
 *
 * Meeting apps edit caption text in place while someone speaks. The tracker turns that into
 * utterances: partial updates while the text changes, then one final line after a short silence,
 * when the caption element disappears, or when the app drops older text.
 */
(function () {
  'use strict';
  if (globalThis.StakeholderCaptions) return;

  const IDLE_MS = 2500;
  const QUESTION_IDLE_MS = 1200; // a line ending in "?" is closed sooner, so its answer starts sooner

  function normalizeText(text) {
    return String(text ?? '').replace(/\s+/g, ' ').trim();
  }

  /** The part of `text` after the first `from` characters, without half a word at the start. */
  function tail(text, from) {
    if (from <= 0) return text.trim();
    let rest = text.slice(from);
    if (/\S/.test(text[from - 1] ?? '') && /^\S/.test(rest)) rest = rest.replace(/^\S+/, '');
    return rest.trim();
  }

  /**
   * update(key, speaker, text, element) on every scan; tick() closes idle utterances; flush() closes all.
   * emit({ id, speaker, text, final }) receives partial and final utterances.
   */
  function createTracker({ emit, idleMs = IDLE_MS, questionIdleMs = QUESTION_IDLE_MS, now = () => Date.now() }) {
    const entries = new Map();

    function finalize(key, entry) {
      const pending = tail(entry.text, entry.committed);
      if (pending) emit({ id: `${key}.${entry.seg}`, speaker: entry.speaker, text: pending, final: true });
      if (pending || entry.sent) entry.seg += 1;
      entry.committed = entry.text.length;
      entry.sent = '';
    }

    return {
      update(key, speaker, rawText, element) {
        const text = normalizeText(rawText);
        let entry = entries.get(key);
        if (!entry) {
          entry = { speaker: speaker || 'Unknown', text: '', committed: 0, seg: 0, sent: '', lastChange: now(), element };
          entries.set(key, entry);
        }
        if (element) entry.element = element;
        if (speaker && speaker !== entry.speaker) {
          // The same element now shows someone else: close the previous speaker's words.
          finalize(key, entry);
          entry.speaker = speaker;
          entry.committed = 0;
          entry.text = '';
        }
        if (text === entry.text) return;
        if (text.length < entry.committed) {
          // The app dropped older text (Meet trims long monologues): count from the start again.
          finalize(key, entry);
          entry.committed = 0;
        }
        entry.text = text;
        entry.lastChange = now();
        const pending = tail(text, entry.committed);
        if (pending && pending !== entry.sent) {
          entry.sent = pending;
          emit({ id: `${key}.${entry.seg}`, speaker: entry.speaker, text: pending, final: false });
        }
      },
      tick() {
        const t = now();
        for (const [key, entry] of entries) {
          const gone = entry.element && entry.element.isConnected === false;
          const limit = /[?？]\s*$/.test(entry.text) ? questionIdleMs : idleMs;
          if ((gone || t - entry.lastChange >= limit) && tail(entry.text, entry.committed)) finalize(key, entry);
          if (gone) entries.delete(key);
        }
      },
      flush() {
        for (const [key, entry] of entries) if (tail(entry.text, entry.committed)) finalize(key, entry);
      },
      size: () => entries.size,
    };
  }

  /** Batches events; a newer partial (or the final) for the same utterance replaces the older one. */
  function createSender({ send, intervalMs = 400 }) {
    let queue = [];
    let timer = null;
    function flushNow() {
      clearTimeout(timer);
      timer = null;
      if (!queue.length) return;
      const events = queue;
      queue = [];
      send(events);
    }
    return {
      push(event) {
        const index = queue.findIndex((queued) => queued.id === event.id);
        if (index === -1) queue.push(event);
        else if (!queue[index].final) queue[index] = event;
        if (!timer) timer = setTimeout(flushNow, intervalMs);
      },
      flushNow,
      pending: () => queue.length,
    };
  }

  /**
   * Run the capture loop for one meeting app.
   * collect() → [{ el, speaker, text }]; getMeta() → { title, meetingKey, url, inMeeting, captionsOn, selfName };
   * observeRoot() → element to watch for changes (or null); ensureCaptions() tries to switch captions on.
   */
  function start({ platform, collect, getMeta, observeRoot, ensureCaptions }) {
    let alive = true;
    const keys = new WeakMap();
    const prefix = Math.random().toString(36).slice(2, 7);
    let counter = 0;
    const keyOf = (el) => {
      let key = keys.get(el);
      if (!key) {
        counter += 1;
        key = `${platform}-${prefix}-${counter}`;
        keys.set(el, key);
      }
      return key;
    };

    function transport(events) {
      if (!alive) return;
      let meta = {};
      try {
        meta = getMeta();
      } catch {
        meta = {};
      }
      const payload = { platform, ...meta, events };
      try {
        chrome.runtime.sendMessage({ type: 'captions', payload }, () => {
          void chrome.runtime.lastError; // the cue card may be closed; the background script keeps finals
        });
      } catch {
        stop(); // the extension was reloaded or removed: this copy of the script is orphaned
      }
    }

    const sender = createSender({ send: transport });
    const tracker = createTracker({ emit: (event) => sender.push(event) });

    let scanQueued = false;
    function scan() {
      scanQueued = false;
      let items = [];
      try {
        items = collect();
      } catch {
        items = [];
      }
      for (const item of items) tracker.update(keyOf(item.el), item.speaker, item.text, item.el);
    }
    const observer = new MutationObserver(() => {
      if (!scanQueued) {
        scanQueued = true;
        setTimeout(scan, 150);
      }
    });
    let observed = null;
    function watch() {
      const root = observeRoot() || null;
      if (root === observed) return;
      observer.disconnect();
      observed = root;
      if (root) observer.observe(root, { childList: true, subtree: true, characterData: true });
    }

    let wasInMeeting = false;
    let lastBeat = 0;
    const timers = [
      setInterval(() => {
        watch();
        scan();
        tracker.tick();
        let meta = {};
        try {
          meta = getMeta();
        } catch {
          meta = {};
        }
        if (wasInMeeting && !meta.inMeeting) {
          tracker.flush();
          sender.flushNow();
        }
        wasInMeeting = Boolean(meta.inMeeting);
        const beatEvery = meta.inMeeting ? 5000 : 30000; // heartbeat so the cue card knows we're here
        if (Date.now() - lastBeat >= beatEvery && !sender.pending()) {
          lastBeat = Date.now();
          transport([]);
        }
      }, 1000),
      setInterval(() => {
        try {
          ensureCaptions?.();
        } catch {
          // best effort only
        }
      }, 2000),
    ];

    function stop() {
      alive = false;
      observer.disconnect();
      timers.forEach(clearInterval);
    }

    window.addEventListener('pagehide', () => {
      tracker.flush();
      sender.flushNow();
    });
    return { stop, scan };
  }

  /** Text helpers shared by the adapters. */
  const textOf = (el) => normalizeText(el?.textContent);
  const insideControls = (el) => Boolean(el.closest('button, [role="button"], [role="menu"], [role="listbox"], [role="dialog"], [aria-hidden="true"]'));

  globalThis.StakeholderCaptions = { createTracker, createSender, start, tail, normalizeText, textOf, insideControls, version: '0.3.0' };
})();
