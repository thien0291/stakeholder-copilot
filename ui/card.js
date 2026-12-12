// Parsing of answer cards. Shared by the cue card page and the tests (no DOM here).

const LABELS = {
  'heard as': 'heard',
  'they want to know': 'want',
  say: 'say',
  'how to say it': 'how',
  'why it lands': 'how', // cards from before v0.3
  'if they push': 'push',
  source: 'source',
};
const LABEL_LINE = /^\s*(?:[-*]\s+)?\**\s*(heard as|they want to know|say|how to say it|why it lands|if they push|source)\s*\**\s*:\s*\**\s*(.*)$/i;

/** Split Claude's answer into card fields. Falls back to raw text when it isn't in card format. */
export function parseCard(text) {
  const fields = { heard: '', want: '', say: '', how: '', push: '', source: '' };
  let current = null;
  let found = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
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
  return found
    ? { fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, clean(value)])) }
    : { raw: String(text ?? '').trim() };
}

const NOT_IN_NOTES = /^["“]?\s*(not in my notes|không có trong ghi chú|chưa có trong ghi chú)/i;

/**
 * True when the card found nothing: its Source starts with "not in my notes".
 * A card that answers from my notes and only misses one detail doesn't count.
 */
export function notInNotes(text) {
  const source = parseCard(text).fields?.source ?? '';
  return NOT_IN_NOTES.test(source.trim());
}
