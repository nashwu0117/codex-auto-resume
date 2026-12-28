import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openStore } from '../plugins/codex-auto-resume/src/store.mjs';
import { fakeCodex, killWatcher, opened, plugin, tmp, until } from './helpers.mjs';

const script = fileURLToPath(new URL('../mac/queue.sh', import.meta.url));

function setup(t) {
  const home = tmp();
  const data = tmp();
  const codex = fakeCodex();
  const store = openStore(data);
  fs.writeFileSync(path.join(data, 'config.json'), '{"language": "zh"}');
  t.after(() => killWatcher(data));
  const thread = (id, originator, more = {}) => {
    const file = path.join(home, `${id}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: 'session_meta', payload: { originator } })}\n`);
    return { id, path: file, cwd: '/work/Shop', preview: `first words of ${id}`, name: null, ...more };
  };
  const env = {
    ...process.env, CODEX_HOME: home, PLUGIN_DATA: data, PLUGIN_ROOT: plugin, CODEX_AUTO_RESUME_CODEX: codex.bin,
    CODEX_AUTO_RESUME_POLL: '0.2', CODEX_AUTO_RESUME_RETRY: '0.1',
  };
  const run = (args, extra = {}) => new Promise((resolve, reject) => {
    execFile('sh', [script, ...args], { env: { ...env, ...extra } }, (error, out) => (error ? reject(error) : resolve(JSON.parse(out))));
  });
  return { home, data, codex, store, thread, run };
}

test('lists conversations by their sidebar name, without scripts', async (t) => {
  const { home, codex, thread, run } = setup(t);
  codex.threads([thread('a1', 'Codex Desktop'), thread('x1', 'codex_exec'), thread('c1', 'codex-tui', { name: 'Named' }), thread('a2', 'Codex Desktop')]);
  fs.writeFileSync(path.join(home, 'session_index.jsonl'), '{"id":"a1","thread_name":"Old"}\nbroken\n{"id":"a1","thread_name":"新名稱"}\n');
  const { zh, conversations, waiting } = await run(['state']);
  assert.equal(zh, true);
  assert.deepEqual(conversations.map((c) => [c.id, c.title, c.folder]), [['a1', '新名稱', 'Shop'], ['c1', 'Named', 'Shop'], ['a2', 'first words of a2', 'Shop']]);
  assert.deepEqual(waiting, []);
});

test('a message added in the window waits, then goes out once and wakes the app', async (t) => {
  const { codex, store, thread, run } = setup(t);
  codex.threads([thread('w1', 'Codex Desktop'), thread('w2', 'codex-tui')]);
  const message = `-it's "two"\n$(lines) \`x\``;
  const added = await run(['add', 'w1', message]);
  assert.equal(added.ok, true);
  assert.match(added.when, /^預計 .*\d\d:\d\d $/);
  await run(['add', 'w2', 'cli']);
  assert.deepEqual(store.queued('w1').map((i) => [i.text, i.origin]), [[message, 'app']]);
  assert.equal(store.queued('w2')[0].origin, 'cli');
  assert.deepEqual(codex.sent(), []);
  codex.usage(true);
  await until(() => codex.sent().length === 2 && !store.watcherAlive());
  assert.deepEqual(codex.sent().sort(), [['w1', message], ['w2', 'cli', 'resume']]);
  assert.deepEqual(opened().filter((l) => /\/w\d$/.test(l)), ['-g codex://threads/wake/w1']);
});

test('deletes exactly the chosen message', async (t) => {
  const { store, run } = setup(t);
  store.markInterrupted('s1'); store.enqueue('s1', 'keep'); store.enqueue('s1', 'typo'); store.enqueue('s2', 'other');
  const { waiting } = await run(['state']);
  assert.equal(waiting.length, 4);
  const typo = waiting.find((i) => i.text === 'typo');
  assert.deepEqual(await run(['remove', 's1', typo.id]), { ok: true });
  assert.deepEqual(await run(['remove', 's1', typo.id]), { ok: false });
  assert.deepEqual(await run(['remove', 's1', 'resume']), { ok: true });
  assert.equal(store.isInterrupted('s1'), false);
  assert.deepEqual([...store.queued('s1'), ...store.queued('s2')].map((i) => i.text), ['keep', 'other']);
});

test('picks up waiting messages again after a restart, without Codex being opened', async (t) => {
  const { codex, store, thread, run } = setup(t);
  codex.threads([thread('s1', 'Codex Desktop')]);
  await run(['state', 'usage']);
  assert.equal(store.watcher(), null);
  store.enqueue('s1', 'from before the restart', 'app');
  await run(['state', 'usage']);
  await until(() => store.watcher());
  assert.deepEqual(codex.sent(), []);
  codex.usage(true);
  await until(() => codex.sent().length && !store.watcherAlive());
  assert.deepEqual(codex.sent(), [['s1', 'from before the restart']]);
});

test('a program that got the old watcher number after a reboot is left alone', async (t) => {
  const { data, store, run } = setup(t);
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => other.kill());
  const { version } = JSON.parse(fs.readFileSync(path.join(plugin, '.codex-plugin/plugin.json'), 'utf8'));
  fs.writeFileSync(path.join(data, 'watcher.lock'), JSON.stringify({ pid: other.pid, version }));
  store.enqueue('s1', 'hi', 'app');
  await run(['state', 'usage']);
  await until(() => store.watcher() && store.watcher().pid !== other.pid);
  assert.equal(other.exitCode ?? other.signalCode, null);
});

test('replaces a watcher left over from an older version', async (t) => {
  const { data, codex, store, thread, run } = setup(t);
  codex.threads([thread('s1', 'Codex Desktop')]);
  const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'watcher.mjs']);
  t.after(() => old.kill());
  fs.writeFileSync(path.join(data, 'watcher.lock'), JSON.stringify({ pid: old.pid, version: '0.0.1' }));
  await run(['add', 's1', 'hi']);
  await until(() => store.watcher() && store.watcher().pid !== old.pid);
  assert.equal(old.signalCode, 'SIGTERM');
});

test('says whether usage is out, and lets the hook know', async (t) => {
  const { codex, store, run } = setup(t);
  assert.equal((await run(['state'])).limited, null);
  assert.equal(store.limit(), null);
  const out = await run(['state', 'usage']);
  assert.equal(out.limited, true);
  assert.match(out.when, /^預計 .*\d\d:\d\d $/);
  assert.equal(store.limit().allowed, false);
  codex.usage(false, { credits: true });
  assert.equal((await run(['state', 'usage'])).limited, false);
  codex.usage(null);
  assert.equal((await run(['state', 'usage'])).limited, null);
  codex.usage(true);
  assert.equal((await run(['state', 'usage'])).limited, false);
});

test('ignores empty text and says when the plugin is missing', async (t) => {
  const { store, run } = setup(t);
  assert.deepEqual(await run(['add', 's1', '  \n']), { ok: false });
  assert.deepEqual(store.sessions(), []);
  assert.deepEqual(await run(['state'], { PLUGIN_ROOT: '' }), { error: 'plugin' });
});
