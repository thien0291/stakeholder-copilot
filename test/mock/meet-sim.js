// Plays a scripted conversation the way Google Meet shows captions: one block per speaker turn,
// the text node grows word by word, a word is corrected in place, and old blocks scroll away.
(() => {
  const SCRIPT = [
    ['Maya Chen', 'Thanks everyone. Quick check-in on Atlas before the holidays.'],
    ['Tom Okafor', 'I saw the licence invoice is still pending. Are we still inside the fifteen|fifty thousand?'],
    ['You', 'Yes. The forecast is forty two thousand, so we keep an eight thousand buffer.'],
    ['Maya Chen', 'Great, thanks. And will search still ship with v2 in January?'],
    ['Priya Nair', 'One more thing. Who is on call during the cutover weekend?'],
    ['Linh Pham', 'Could we get a written summary of the risks by Friday?'],
  ];
  const region = document.getElementById('captions');
  const list = region.querySelector('.caption-list');
  const firstTrailer = list.querySelector('.trailer');
  const cc = document.getElementById('cc');
  const status = document.getElementById('status');
  let running = false;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function setCaptions(on) {
    cc.setAttribute('aria-pressed', String(on));
    cc.querySelector('.google-symbols').textContent = on ? 'closed_caption' : 'closed_caption_off';
    region.hidden = !on;
    status.textContent = on ? 'Captions on.' : 'Captions off.';
    if (on && !running) run();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey) setCaptions(cc.getAttribute('aria-pressed') !== 'true');
  });
  cc.addEventListener('click', () => setCaptions(cc.getAttribute('aria-pressed') !== 'true'));

  function newBlock(speaker) {
    const block = document.createElement('div');
    block.className = 'caption-block';
    const who = document.createElement('div');
    who.className = 'who';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    const name = document.createElement('span');
    name.textContent = speaker;
    who.append(avatar, name);
    const text = document.createElement('div');
    text.className = 'words';
    text.append(document.createTextNode(''));
    block.append(who, text);
    list.insertBefore(block, firstTrailer);
    const blocks = list.querySelectorAll('.caption-block');
    if (blocks.length > 3) blocks[0].remove(); // Meet keeps only the last few on screen
    return text.firstChild;
  }

  async function run() {
    running = true;
    status.textContent = 'Playing the conversation…';
    await sleep(800);
    let lastSpeaker = null;
    let node = null;
    for (const [speaker, sentence] of SCRIPT) {
      if (speaker !== lastSpeaker) {
        node = newBlock(speaker);
        lastSpeaker = speaker;
      }
      for (const word of sentence.split(' ')) {
        const [first, corrected] = word.split('|');
        node.nodeValue = `${node.nodeValue} ${first}`.trimStart();
        await sleep(170);
        if (corrected) {
          await sleep(250);
          node.nodeValue = node.nodeValue.slice(0, -first.length) + corrected; // Meet fixes words in place
        }
      }
      await sleep(3200); // longer than the extension's 2.5 s pause, so the line is closed
    }
    status.textContent = 'Conversation finished. Replay to run it again.';
    running = false;
  }

  document.getElementById('replay').addEventListener('click', () => {
    if (running) return;
    list.querySelectorAll('.caption-block').forEach((block) => block.remove());
    if (cc.getAttribute('aria-pressed') === 'true') run();
    else setCaptions(true);
  });
})();
