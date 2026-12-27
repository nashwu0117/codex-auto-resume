import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { openStore } from '../plugins/codex-auto-resume/src/store.mjs';
import { fakeCodex, killWatcher, runHook, tmp } from './helpers.mjs';

const LIMIT = 'You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro) or try again at 11:31 PM.';

function setup(t) {
  const data = tmp();
  const codex = fakeCodex();
  t.after(() => killWatcher(data));
  const hook = (event, env) => runHook({ session_id: 's1', ...event }, { data, codex, env });
  return {
    data, codex, store: openStore(data), hook,
    prompt: (prompt, extra) => hook({ hook_event_name: 'UserPromptSubmit', prompt, ...extra }),
    model: (status, extra) => hook({ hook_event_name: 'PostModelRequest', thread_id: 's1', status, error: status === 'failed' ? LIMIT : null, ...extra }),
  };
}

test('with usage left nothing is touched and Codex is not even asked', async (t) => {
  const { prompt, codex, store } = setup(t);
  assert.equal(await prompt('hello'), null);
  assert.equal(codex.reads(), 0);
  assert.deepEqual(store.sessions(), []);
});

test('hitting the limit marks the conversation and holds later messages', async (t) => {
  const { prompt, model, store } = setup(t);
  await model('failed');
  assert.equal(store.isInterrupted('s1'), true);
  const text = '-v "quoted"\n第二行 $(x)';
  const out = await prompt(text);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /已排隊（第 1 則），預計 .*\d\d:\d\d 自動送出/);
  assert.deepEqual(store.queued('s1').map((i) => i.text), [text]);
  const list = await prompt('q:list');
  assert.match(list.reason, /1\. （繼續中斷的任務）\n2\. -v "quoted" 第二行/);
  assert.match((await prompt(' Q:CLEAR ')).reason, /已清空 1 則排隊訊息，並取消自動繼續/);
  assert.deepEqual(store.sessions(), []);
  assert.match((await prompt('q:list')).reason, /沒有排隊/);
  assert.equal((await prompt('still limited')).decision, 'block');
});

test('two messages sent at the same moment are both kept', async (t) => {
  const { prompt, model, store } = setup(t);
  await model('failed');
  await Promise.all([prompt('one'), prompt('two')]);
  assert.deepEqual(store.queued('s1').map((i) => i.text).sort(), ['one', 'two']);
});

test('a message goes through when usage is back, unknown, or covered by credits', async (t) => {
  for (const usage of [[true], [null], [false, { credits: true }]]) {
    const { prompt, store, codex } = setup(t);
    codex.usage(...usage);
    store.setLimit({ hitAt: 1 });
    store.markInterrupted('s1');
    assert.equal(await prompt('hello'), null);
    assert.equal(store.isInterrupted('s1'), false);
  }
});

test('a successful answer cancels the pending continue', async (t) => {
  const { model, store } = setup(t);
  await model('failed'); store.addAttempt('s1');
  await model('completed');
  assert.equal(store.isInterrupted('s1'), false);
  assert.equal(store.attempts('s1').count, 0);
});

test('subagents, codex exec and other errors are left alone', async (t) => {
  const { model, prompt, store, data } = setup(t);
  await model('failed', { thread_id: 'child' });
  await model('failed', { agent_id: 'x' });
  await model('failed', { error: 'stream disconnected' });
  const transcript = path.join(data, 'exec.jsonl');
  fs.writeFileSync(transcript, '{"payload":{"originator":"codex_exec","source":"exec"}}\n');
  await model('failed', { transcript_path: transcript });
  assert.equal(store.limit(), null);
  store.setLimit({ hitAt: 1 });
  assert.equal(await prompt('hello', { transcript_path: transcript }), null);
  assert.deepEqual(store.sessions(), []);
});

test('autoContinue: false still holds messages', async (t) => {
  const { model, prompt, store, data } = setup(t);
  fs.writeFileSync(path.join(data, 'config.json'), '{"autoContinue": false, "language": "en"}');
  await model('failed');
  assert.equal(store.isInterrupted('s1'), false);
  assert.match((await prompt('hi')).reason, /^Queued \(#1\)\. Sends automatically around/);
});

test('damaged input never blocks the user', async (t) => {
  const { hook } = setup(t);
  assert.equal(await hook({ hook_event_name: 'UserPromptSubmit' }), null);
});
