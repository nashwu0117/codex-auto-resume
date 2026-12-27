import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { openStore } from '../plugins/codex-auto-resume/src/store.mjs';
import { fakeCodex, killWatcher, opened, plugin, tmp, until, wait } from './helpers.mjs';

function setup(t, env = {}) {
  const data = tmp();
  const codex = fakeCodex();
  const store = openStore(data);
  fs.writeFileSync(path.join(data, 'config.json'), '{"language": "zh"}');
  t.after(() => killWatcher(data));
  const start = () => spawn(process.execPath, [path.join(plugin, 'src/watcher.mjs'), data], {
    stdio: 'inherit',
    env: {
      ...process.env, CODEX_AUTO_RESUME_CODEX: codex.bin,
      CODEX_AUTO_RESUME_POLL: '0.2', CODEX_AUTO_RESUME_RETRY: '0.1', CODEX_AUTO_RESUME_BACKOFF: '0.4', ...env,
    },
  });
  const finished = (child) => new Promise((r) => child.on('exit', r));
  return { data, codex, store, start, finished };
}

test('waits while limited, then continues first and sends messages in order', async (t) => {
  const { codex, store, start, finished } = setup(t);
  store.setLimit({ hitAt: 1 });
  store.markInterrupted('s1'); store.enqueue('s1', '-one\n"x"'); store.enqueue('s1', 'two'); store.enqueue('s2', 'three');
  const child = start();
  await until(() => codex.reads() >= 3);
  assert.deepEqual(codex.sent(), []);
  codex.usage(true);
  await finished(child);
  assert.deepEqual(codex.sent(), [['s1', '繼續'], ['s1', '-one\n"x"'], ['s1', 'two'], ['s2', 'three']]);
  assert.equal(store.limit(), null);
  assert.equal(store.watcherAlive(), false);
});

test('closed conversations are opened: terminal ones by the service, app ones by the app', async (t) => {
  const { codex, store, start, finished } = setup(t);
  codex.usage(true);
  store.markInterrupted('c1', 'cli'); store.enqueue('c1', 'one', 'cli');
  store.markInterrupted('a1', 'app'); store.enqueue('a1', 'two', 'app');
  await finished(start());
  const sent = (session) => codex.sent().filter(([s]) => s === session);
  assert.deepEqual(sent('c1'), [['c1', '繼續', 'resume'], ['c1', 'one', 'resume']]);
  assert.deepEqual(sent('a1'), [['a1', '繼續'], ['a1', 'two']]);
  // Once, after everything is queued, without bringing the app to the front.
  assert.deepEqual(opened().filter((l) => /\/[ac]1$/.test(l)), ['-g codex://threads/wake/a1']);
  assert.equal(codex.serviceStarts(), 1);
});

test('a limit hit while usage was being checked is not mistaken for a reset', async (t) => {
  const { codex, store, start } = setup(t);
  codex.usage(true); codex.slowUsage();
  store.enqueue('s1', 'earlier');
  start();
  await until(() => codex.reads() === 1);
  await wait(200);
  codex.usage(false);
  store.markInterrupted('s2'); store.enqueue('s2', 'later');
  await until(() => codex.reads() >= 3);
  assert.deepEqual(codex.sent(), [['s1', 'earlier']]);
});

test('credits alone are never spent by the watcher', async (t) => {
  const { codex, store, start } = setup(t);
  codex.usage(false, { credits: true });
  store.markInterrupted('s1');
  start();
  await until(() => codex.reads() >= 3);
  assert.deepEqual(codex.sent(), []);
});

test('a failed delivery is kept and retried without losing order', async (t) => {
  const { codex, store, start, finished } = setup(t);
  codex.usage(true); codex.breakQueue(true);
  store.enqueue('s1', 'one'); store.enqueue('s1', 'two');
  const child = start();
  await until(() => /could not deliver/.test(fs.readFileSync(path.join(store.dir, 'watcher.log'), 'utf8')), 5000).catch(() => {});
  codex.breakQueue(false);
  await finished(child);
  assert.deepEqual(codex.sent(), [['s1', 'one'], ['s1', 'two']]);
});

test('messages survive when a conversation cannot be reached at all', async (t) => {
  const { codex, store, start, finished } = setup(t);
  codex.usage(true); codex.breakQueue(true);
  store.enqueue('s1', 'one');
  await finished(start());
  assert.deepEqual(store.queued('s1').map((i) => i.text), ['one']);
});

test('only one watcher runs', async (t) => {
  const { codex, store, start, finished } = setup(t);
  store.enqueue('s1', 'one');
  start();
  await until(() => store.watcherAlive());
  await finished(start());
  codex.usage(true);
  await until(() => !store.watcherAlive());
  assert.deepEqual(codex.sent(), [['s1', 'one']]);
});

test('q:clear while waiting ends the watcher without sending', async (t) => {
  const { codex, store, start, finished } = setup(t);
  store.enqueue('s1', 'one');
  const child = start();
  await until(() => codex.reads() >= 1);
  store.clear('s1');
  await finished(child);
  assert.deepEqual(codex.sent(), []);
});

test('gives up after three continues that never got an answer', async (t) => {
  const { codex, store, start, finished } = setup(t);
  codex.usage(true);
  for (let i = 0; i < 4; i++) {
    store.markInterrupted('s1');
    await finished(start());
  }
  assert.equal(codex.sent().length, 3);
  assert.equal(store.isInterrupted('s1'), false);
  await wait(0);
});
