import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { openStore } from '../plugins/codex-auto-resume/src/store.mjs';
import { tmp } from './helpers.mjs';

const texts = (store, s) => store.queued(s).map((i) => i.text);

test('messages keep their order and stay in their own conversation', () => {
  const store = openStore(tmp());
  store.enqueue('a', 'one'); store.enqueue('b', 'other'); store.enqueue('a', 'two');
  assert.deepEqual(texts(store, 'a'), ['one', 'two']);
  assert.equal(store.clear('a'), 2);
  assert.deepEqual(texts(store, 'a'), []);
  assert.deepEqual(texts(store, 'b'), ['other']);
  assert.deepEqual(store.sessions(), ['b']);
});

test('a claimed message leaves the queue and returns to the same place', () => {
  const store = openStore(tmp());
  store.enqueue('a', 'one'); store.enqueue('a', 'two');
  const [first] = store.queued('a');
  assert.equal(store.claim(first), true);
  assert.equal(store.claim(first), false);
  assert.deepEqual(texts(store, 'a'), ['two']);
  store.unclaim(first);
  assert.deepEqual(texts(store, 'a'), ['one', 'two']);
});

test('the lock left by a dead process is taken over, a live one is not', () => {
  const dir = tmp();
  const store = openStore(dir);
  fs.writeFileSync(path.join(dir, 'watcher.lock'), JSON.stringify({ pid: 2 ** 22 + 12345 }));
  assert.equal(store.lock(), true);
  assert.equal(openStore(dir).lock(), false);
  store.unlock();
  assert.equal(store.watcherAlive(), false);
});

test('session ids cannot escape the data folder', () => {
  assert.throws(() => openStore(tmp()).enqueue('../x', 'hi'));
});
