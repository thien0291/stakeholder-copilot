import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCard, notInNotes } from '../ui/card.js';

const CARD = [
  '**Heard as:** Có gì mình cần AWS giúp không?',
  '**They want to know:** What help to ask AWS for, and by when.',
  '**Say:** Two things: model access on the new account, and a written note on inference.',
  'Both by Friday.',
  '**How to say it:** Lead with the two items; skip the account history.',
  '**If they push:** I can send the details today.',
  '**Source:** my note; project brief',
].join('\n');

test('parseCard reads every field, joining wrapped lines', () => {
  const { fields } = parseCard(CARD);
  assert.equal(fields.heard, 'Có gì mình cần AWS giúp không?');
  assert.equal(fields.want, 'What help to ask AWS for, and by when.');
  assert.equal(fields.say, 'Two things: model access on the new account, and a written note on inference. Both by Friday.');
  assert.equal(fields.how, 'Lead with the two items; skip the account history.');
  assert.equal(fields.push, 'I can send the details today.');
  assert.equal(fields.source, 'my note; project brief');
});

test('parseCard still reads cards in the old format, and falls back to raw text', () => {
  const old = parseCard('**Say:** Yes, $42k of $50k.\n**Why it lands:** Tom tracks the budget.\n**Source:** facts.md');
  assert.equal(old.fields.say, 'Yes, $42k of $50k.');
  assert.equal(old.fields.how, 'Tom tracks the budget.');
  assert.equal(old.fields.want, '');
  assert.deepEqual(parseCard('Just some text.'), { raw: 'Just some text.' });
});

test('notInNotes: only a card that found nothing sends the question to the project search', () => {
  assert.equal(notInNotes('**Say:** I will confirm.\n**Source:** not in my notes'), true);
  assert.equal(notInNotes('**Say:** Em sẽ xác nhận.\n**Source:** Không có trong ghi chú'), true);
  assert.equal(notInNotes('**Say:** UAT is 28–31 Dec.\n**Source:** project brief. Client satisfaction: not in my notes.'), false);
  assert.equal(notInNotes(CARD), false);
  assert.equal(notInNotes('not in my notes, but no card format'), false);
});
