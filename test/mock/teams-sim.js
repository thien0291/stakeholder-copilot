// Plays a scripted conversation the way Teams (web, 2026 layout) shows live captions:
// one message per utterance with [data-tid="author"] and [data-tid="closed-caption-text"].
(() => {
  const SCRIPT = [
    ['Tom Okafor', 'Before we start, is the licence approved yet?'],
    ['Alex Tran', 'Not yet. Procurement expects it on the twentieth, which still keeps the launch date.'],
    ['Priya Nair', 'Then is the rollback test still on the sixteenth?'],
    ['Tom Okafor', 'And what happens to the budget if the licence slips two weeks?'],
  ];
  const toggle = document.getElementById('closed-captions-button');
  const host = document.getElementById('caption-host');
  const status = document.getElementById('status');
  let list = null;
  let running = false;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function captionsOn() {
    if (list) return;
    toggle.setAttribute('data-tid', 'closed-captions-button-on');
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-tid', 'closed-caption-renderer-wrapper');
    list = document.createElement('div');
    list.setAttribute('data-tid', 'closed-caption-v2-virtual-list-content');
    wrapper.append(list);
    host.append(wrapper);
    status.textContent = 'Live captions on.';
    run();
  }
  toggle.addEventListener('click', captionsOn);

  function newMessage(speaker) {
    const message = document.createElement('div');
    message.className = 'fui-ChatMessageCompact';
    const head = document.createElement('div');
    const author = document.createElement('span');
    author.setAttribute('data-tid', 'author');
    author.textContent = speaker;
    head.append(author);
    const body = document.createElement('div');
    const text = document.createElement('span');
    text.setAttribute('data-tid', 'closed-caption-text');
    body.append(text);
    message.append(head, body);
    list.append(message);
    return text;
  }

  async function run() {
    if (running) return;
    running = true;
    status.textContent = 'Playing the conversation…';
    await sleep(800);
    for (const [speaker, sentence] of SCRIPT) {
      const text = newMessage(speaker);
      for (const word of sentence.split(' ')) {
        text.textContent = `${text.textContent} ${word}`.trimStart();
        await sleep(160);
      }
      await sleep(3000);
    }
    status.textContent = 'Conversation finished. Replay to run it again.';
    running = false;
  }

  document.getElementById('replay').addEventListener('click', () => {
    if (!list) captionsOn();
    else run();
  });
})();
