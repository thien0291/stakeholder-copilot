/*
 * Microsoft Teams (web) adapter. Teams renders each caption as a message with test ids:
 * [data-tid="author"] and [data-tid="closed-caption-text"]. Container ids follow the open-source
 * Live-Captions-Saver (MIT) and TranscripTonic (MIT) extensions, including the 2026 redesign.
 * The Teams desktop app is not supported: join the meeting in the browser.
 */
(function () {
  'use strict';
  const SC = globalThis.StakeholderCaptions;
  if (!SC || globalThis.__stakeholderCopilotTeams) return;
  globalThis.__stakeholderCopilotTeams = true;

  const CONTAINERS = [
    '[data-tid="closed-caption-renderer-wrapper"]',
    '[data-tid="closed-caption-v2-window-wrapper"]',
    '[data-tid="closed-captions-renderer"]',
    '[data-tid="closed-caption-v2-virtual-list-content"]',
  ];
  const LEAVE_BUTTONS = [
    '#hangup-button',
    'button[data-tid="hangup-main-btn"]',
    'button[data-tid="hangup-leave-button"]',
    'button[data-tid="hangup-end-meeting-button"]',
    'button[data-tid="hangup-button"]',
    'button[data-tid="anon-hangup-button"]',
  ];

  const captionRoot = () => CONTAINERS.map((selector) => document.querySelector(selector)).find(Boolean) ?? null;
  const inMeeting = () => LEAVE_BUTTONS.some((selector) => document.querySelector(selector)) || Boolean(captionRoot());

  function collect() {
    const items = [];
    for (const textEl of document.querySelectorAll('[data-tid="closed-caption-text"]')) {
      const block = textEl.closest('.fui-ChatMessageCompact, [data-tid="closed-caption-message"], [role="listitem"]') ?? textEl.parentElement?.parentElement;
      const speaker = SC.textOf(block?.querySelector('[data-tid="author"]')) || SC.textOf(textEl.parentElement?.previousElementSibling);
      const text = SC.textOf(textEl);
      if (text) items.push({ el: textEl, speaker: speaker || 'Unknown', text });
    }
    if (items.length) return items;

    // Older layout without the text test id: the text's parent follows the speaker.
    const list = document.querySelector('[data-tid="closed-caption-v2-virtual-list-content"]');
    if (!list) return items;
    const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
    const hosts = new Set();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement;
      if (!node.nodeValue.trim() || !host || hosts.has(host)) continue;
      hosts.add(host);
      const speaker = SC.textOf(host.parentElement?.previousElementSibling);
      const text = SC.textOf(host);
      if (speaker && speaker.length <= 60 && text && text !== speaker) items.push({ el: host, speaker, text });
    }
    return items;
  }

  function title() {
    const parts = document.title.split('|').map((part) => part.trim()).filter(Boolean);
    const raw = parts.length > 2 ? parts[1] : parts[0] ?? '';
    return raw.replace(/Microsoft Teams/gi, '').replace(/^\(\d+\)\s*/, '').trim() || 'Teams meeting';
  }

  const today = () => new Date().toISOString().slice(0, 10);

  function getMeta() {
    const name = title();
    return {
      title: name,
      meetingKey: `teams:${name}:${today()}`,
      url: location.origin + location.pathname,
      inMeeting: inMeeting(),
      captionsOn: Boolean(captionRoot()),
      selfName: '',
    };
  }

  // Try to switch live captions on after joining: the captions toggle if it's pinned, else the shortcut.
  let attempts = 0;
  let wereOn = false;
  function ensureCaptions() {
    if (captionRoot()) {
      wereOn = true;
      return;
    }
    if (!inMeeting() || wereOn || attempts >= 4) return;
    attempts += 1;
    const toggle = document.querySelector('[id="closed-captions-button"][data-tid^="closed-captions-button-"]');
    if (toggle && toggle.getAttribute('data-tid') !== 'closed-captions-button-on') {
      toggle.click();
      return;
    }
    const mac = /Mac/i.test(navigator.platform);
    const keys = mac ? { key: 'a', code: 'KeyA', metaKey: true, shiftKey: true } : { key: 'c', code: 'KeyC', altKey: true, shiftKey: true };
    document.dispatchEvent(new KeyboardEvent('keydown', { ...keys, bubbles: true }));
  }

  SC.start({ platform: 'teams', collect, getMeta, observeRoot: captionRoot, ensureCaptions });
})();
