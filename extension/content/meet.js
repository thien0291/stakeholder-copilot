/*
 * Google Meet adapter. Meet shows captions in a region; each caption block has the speaker's name
 * followed by the caption text. Selectors follow the open-source TranscripTonic extension (MIT),
 * which tracks Meet's DOM: the region is div[role="region"][tabindex="0"], the text element's
 * previous sibling holds the speaker, captions toggle with the "c" key.
 */
(function () {
  'use strict';
  const SC = globalThis.StakeholderCaptions;
  if (!SC || globalThis.__stakeholderCopilotMeet) return;
  globalThis.__stakeholderCopilotMeet = true;

  const CAPTION_ICONS = ['closed_caption_off', 'closed_caption', 'translate_cc', 'subtitles', 'subtitles_off'];

  function icons(names) {
    return [...document.querySelectorAll('.google-symbols, .material-icons-extended, .material-symbols-outlined')].filter((el) =>
      names.includes(el.textContent.trim()),
    );
  }

  const inMeeting = () => icons(['call_end']).length > 0;

  function captionsButton() {
    return icons(CAPTION_ICONS)[0]?.closest('button') ?? document.querySelector('button[aria-label*="caption" i], button[aria-label*="phụ đề" i]');
  }

  /** Caption blocks inside a region: the text host's previous sibling is the speaker. */
  function collectFrom(root) {
    const items = [];
    const hosts = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim()) continue;
      let host = node.parentElement;
      for (let depth = 0; host && host !== root && !host.previousElementSibling && depth < 2; depth += 1) host = host.parentElement;
      if (!host || host === root || hosts.has(host)) continue;
      hosts.add(host);
      const parent = host.parentElement;
      if (!parent || parent.lastElementChild !== host || parent.childElementCount > 4 || SC.insideControls(host)) continue;
      const speaker = SC.textOf(host.previousElementSibling);
      const text = SC.textOf(host);
      if (!speaker || speaker.length > 60 || /[.!?…]$/.test(speaker) || !text || text === speaker || text.includes(speaker + ' ')) continue;
      items.push({ el: host, speaker, text });
    }
    return items;
  }

  function captionRoot() {
    const regions = [...document.querySelectorAll('div[role="region"][tabindex="0"]')];
    return regions.find((region) => collectFrom(region).length > 0) ?? regions.find((region) => /caption|phụ đề/i.test(region.getAttribute('aria-label') ?? '')) ?? null;
  }

  function title() {
    const fromUi = SC.textOf(document.querySelector('.u6vdEc'));
    if (fromUi) return fromUi;
    return document.title.replace(/^Meet\s*[-–:]\s*/i, '').trim() || location.pathname.slice(1);
  }

  const today = () => new Date().toISOString().slice(0, 10);

  function getMeta() {
    const root = captionRoot();
    const pressed = captionsButton()?.getAttribute('aria-pressed');
    return {
      title: title(),
      meetingKey: `meet:${location.pathname}:${today()}`,
      url: location.origin + location.pathname,
      inMeeting: inMeeting(),
      captionsOn: pressed === 'true' || Boolean(root && collectFrom(root).length),
      selfName: SC.textOf(document.querySelector('.awLEm')),
    };
  }

  // Turn captions on once after joining. Stop once they've been on, so turning them off sticks.
  let attempts = 0;
  let wereOn = false;
  function ensureCaptions() {
    if (!inMeeting()) return;
    const pressed = captionsButton()?.getAttribute('aria-pressed');
    if (pressed === 'true') {
      wereOn = true;
      return;
    }
    if (wereOn || attempts >= 8 || pressed !== 'false') return;
    attempts += 1;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', keyCode: 67, which: 67, bubbles: true }));
  }

  SC.start({
    platform: 'meet',
    collect: () => {
      const root = captionRoot();
      return root ? collectFrom(root) : [];
    },
    getMeta,
    observeRoot: captionRoot,
    ensureCaptions,
  });
})();
