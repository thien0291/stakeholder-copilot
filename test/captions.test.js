import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../extension/content/captions-core.js';

const { createTracker, createSender, tail } = globalThis.StakeholderCaptions;

function harness() {
  let now = 0;
  const events = [];
  const tracker = createTracker({ emit: (event) => events.push(event), idleMs: 2500, now: () => now });
  return {
    tracker,
    events,
    at: (ms) => {
      now = ms;
    },
    summary: () => events.map((event) => [event.id, event.speaker, event.text, event.final]),
  };
}

test('tail() returns the new words without half a word', () => {
  assert.equal(tail('Hello world again', 0), 'Hello world again');
  assert.equal(tail('Hello world again', 6), 'world again');
  assert.equal(tail('Hello world again', 8), 'again');
});

test('partials while the caption grows, then one final line after a pause', () => {
  const h = harness();
  h.tracker.update('k', 'Tom', 'Are we');
  h.tracker.update('k', 'Tom', 'Are we  still');
  h.tracker.update('k', 'Tom', 'Are we still');
  h.at(1000);
  h.tracker.tick();
  h.at(4000);
  h.tracker.tick();
  h.tracker.tick();
  assert.deepEqual(h.summary(), [
    ['k.0', 'Tom', 'Are we', false],
    ['k.0', 'Tom', 'Are we still', false],
    ['k.0', 'Tom', 'Are we still', true],
  ]);
});

test('Meet keeps growing the same block after a pause: only the new words become the next line', () => {
  const h = harness();
  h.tracker.update('k', 'Maya', 'Thanks everyone.');
  h.at(3000);
  h.tracker.tick();
  h.tracker.update('k', 'Maya', 'Thanks everyone. Quick check-in on Atlas.');
  h.at(6000);
  h.tracker.tick();
  assert.deepEqual(h.summary(), [
    ['k.0', 'Maya', 'Thanks everyone.', false],
    ['k.0', 'Maya', 'Thanks everyone.', true],
    ['k.1', 'Maya', 'Quick check-in on Atlas.', false],
    ['k.1', 'Maya', 'Quick check-in on Atlas.', true],
  ]);
});

test('a word corrected in place is sent as an updated partial', () => {
  const h = harness();
  h.tracker.update('k', 'Tom', 'inside the fifteen');
  h.tracker.update('k', 'Tom', 'inside the fifty thousand?');
  h.at(3000);
  h.tracker.tick();
  assert.deepEqual(h.summary().at(-1), ['k.0', 'Tom', 'inside the fifty thousand?', true]);
});

test('when the app drops older text, counting starts again', () => {
  const h = harness();
  h.tracker.update('k', 'Maya', 'A long monologue that goes on and on');
  h.at(3000);
  h.tracker.tick();
  h.tracker.update('k', 'Maya', 'and on');
  assert.deepEqual(h.summary().at(-1), ['k.1', 'Maya', 'and on', false]);
});

test('a new speaker in the same element closes the previous line', () => {
  const h = harness();
  h.tracker.update('k', 'Tom', 'Budget first');
  h.tracker.update('k', 'Priya', 'Rollback next');
  assert.deepEqual(h.summary(), [
    ['k.0', 'Tom', 'Budget first', false],
    ['k.0', 'Tom', 'Budget first', true],
    ['k.1', 'Priya', 'Rollback next', false],
  ]);
});

test('a caption element that disappears is closed and forgotten', () => {
  const h = harness();
  const element = { isConnected: true };
  h.tracker.update('k', 'Tom', 'Bye for now', element);
  element.isConnected = false;
  h.tracker.tick();
  assert.deepEqual(h.summary().at(-1), ['k.0', 'Tom', 'Bye for now', true]);
  assert.equal(h.tracker.size(), 0);
});

test('flush() closes everything still open', () => {
  const h = harness();
  h.tracker.update('a', 'Tom', 'one');
  h.tracker.update('b', 'Maya', 'two');
  h.tracker.flush();
  assert.deepEqual(h.summary().filter((event) => event[3]).map((event) => event[2]), ['one', 'two']);
});

test('the sender keeps the newest partial and never replaces a final', () => {
  const sent = [];
  const sender = createSender({ send: (events) => sent.push(events), intervalMs: 10_000 });
  sender.push({ id: 'a', text: 'x', final: false });
  sender.push({ id: 'a', text: 'xy', final: false });
  sender.push({ id: 'a', text: 'xyz', final: true });
  sender.push({ id: 'a', text: 'late', final: false });
  sender.push({ id: 'b', text: 'other', final: false });
  sender.flushNow();
  sender.flushNow();
  assert.deepEqual(sent, [
    [
      { id: 'a', text: 'xyz', final: true },
      { id: 'b', text: 'other', final: false },
    ],
  ]);
});

test('a caption ending in "?" is finalized sooner, so its answer starts sooner', () => {
  let now = 0;
  const events = [];
  const tracker = createTracker({ emit: (event) => events.push(event), idleMs: 2500, questionIdleMs: 1200, now: () => now });
  tracker.update('q', 'Tom', 'Are we inside the budget?');
  now = 1300;
  tracker.tick();
  assert.equal(events.at(-1).final, true, 'a question closes after 1.2 s');
  tracker.update('s', 'Tom', 'We are inside the budget');
  now = 2700;
  tracker.tick();
  assert.equal(events.at(-1).final, false, 'a statement waits the full 2.5 s');
  now = 3900;
  tracker.tick();
  assert.equal(events.at(-1).final, true);
});
