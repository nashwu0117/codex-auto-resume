// Runs the installed plugin inside the real Codex, with a private CODEX_HOME and a fake model server.
// Needs `codex` on PATH. No account, no quota.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { killWatcher, opened, tmp, until, wait } from './helpers.mjs';

const real = execFileSync('sh', ['-c', 'command -v codex'], { encoding: 'utf8' }).trim();
// Set to e.g. "owner/repo --ref stable" to test a published version.
const source = process.env.CAR_MARKETPLACE?.split(' ') ?? [fileURLToPath(new URL('..', import.meta.url))];
const root = fs.realpathSync(tmp());
const home = path.join(root, 'home');
const work = path.join(root, 'work');
const data = path.join(home, 'plugins/data/codex-auto-resume-codex-auto-resume');
const shim = path.join(root, 'codex');
const env = {
  ...process.env, CODEX_HOME: home, CODEX_AUTO_RESUME_CODEX: shim, LC_ALL: 'zh_TW.UTF-8',
  CODEX_AUTO_RESUME_POLL: '0.5', CODEX_AUTO_RESUME_RETRY: '0.5',
};
const codex = (...args) => execFileSync(real, args, { env, cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let limited = false;
const requests = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; }).on('end', () => {
    if (req.method !== 'POST') return res.writeHead(404).end();
    const users = JSON.parse(body).input.filter((i) => i.role === 'user');
    requests.push({ thread: JSON.parse(body).prompt_cache_key, text: users.at(-1)?.content.at(-1)?.text, limited });
    if (limited) {
      const error = { type: 'usage_limit_reached', message: 'limit', plan_type: 'plus', resets_at: Math.floor(Date.now() / 1000) + 3600 };
      return res.writeHead(429, { 'content-type': 'application/json' }).end(JSON.stringify({ error }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const item = { type: 'message', role: 'assistant', id: 'm', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] };
    const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 };
    for (const event of [
      { type: 'response.created', response: { id: 'r' } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: 'r', usage } },
    ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
});
const setLimited = (on) => {
  limited = on;
  fs.writeFileSync(path.join(root, 'usage.tmp'), JSON.stringify({
    ordinaryUsageAllowed: !on,
    rateLimits: { primary: { usedPercent: on ? 100 : 1, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 } },
  }));
  fs.renameSync(path.join(root, 'usage.tmp'), path.join(root, 'usage.json'));
};
const received = (from = 0) => requests.slice(from).map((r) => r.text);

// Stands in for the desktop app: a long-lived app-server with conversations open.
class Client {
  #id = 0; #answers = new Map(); events = [];
  constructor() {
    this.child = spawn(real, ['app-server'], { env, cwd: work, stdio: ['pipe', 'pipe', 'ignore'] });
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => {
      const m = JSON.parse(line);
      if ('id' in m && !m.method) this.#answers.get(m.id)?.(m);
      else this.events.push(m);
    });
  }
  call(method, params) {
    const id = ++this.#id;
    this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    return new Promise((resolve, reject) => {
      this.#answers.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    });
  }
  async init(name = 'Codex Desktop') {
    await this.call('initialize', { clientInfo: { name, title: name, version: '1' }, capabilities: { experimentalApi: true } });
    this.child.stdin.write('{"method":"initialized"}\n');
    return this;
  }
  hooks = async () => (await this.call('hooks/list', { cwds: [work] })).data[0].hooks;
  thread = async () => (await this.call('thread/start', { cwd: work })).thread.id;
  turns = (id) => this.events.filter((e) => e.method === 'turn/completed' && e.params.threadId === id).length;
  async say(threadId, text) {
    const before = this.turns(threadId);
    await this.call('turn/start', { threadId, input: [{ type: 'text', text }] });
    await until(() => this.turns(threadId) > before, 20_000);
    return this.events.filter((e) => e.method === 'hook/completed' && e.params.threadId === threadId).at(-1)?.params.run;
  }
}

let app;
test.before(async () => {
  fs.mkdirSync(home); fs.mkdirSync(work);
  fs.writeFileSync(shim, `#!/bin/sh
if [ "$1" = queue ] || [ "$2" = daemon ]; then exec "${real}" "$@"; fi
exec "${process.execPath}" "${root}/usage.cjs"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'usage.cjs'), `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); if (m.id === undefined) return;
  console.log(JSON.stringify({ id: m.id, result: m.id ? JSON.parse(require('fs').readFileSync(__dirname + '/usage.json')) : {} }));
});`);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  setLimited(false);
  const config = path.join(home, 'config.toml');
  fs.writeFileSync(config, `model = "gpt-5"
model_provider = "mock"
[model_providers.mock]
name = "mock"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[projects."${work}"]
trust_level = "trusted"
`);
  codex('plugin', 'marketplace', 'add', ...source);
  codex('plugin', 'add', 'codex-auto-resume@codex-auto-resume');
  // Approve the hooks the way a user does in the review screen, in this private home only.
  const setup = await new Client().init();
  const hooks = await setup.hooks();
  setup.child.kill();
  assert.equal(hooks.length, 3);
  fs.appendFileSync(config, hooks.map((h) => {
    const [definition, content] = h.currentHash.split('/');
    return `\n[hooks.state."${h.key}"]\ntrusted_hash = "${definition}"\n${content ? `trusted_content_hash = "${content}"\n` : ''}`;
  }).join(''));
  app = await new Client().init();
  assert.deepEqual((await app.hooks()).map((h) => h.trustStatus), ['trusted', 'trusted', 'trusted']);
});
test.after(() => {
  try { codex('app-server', 'daemon', 'stop'); } catch {}
  app?.child.kill(); killWatcher(data);
  server.close(); server.closeAllConnections?.();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

test('limit, hold, reset, deliver', { timeout: 90_000 }, async () => {
  const main = await app.thread();
  const fresh = await app.thread();
  await app.say(main, 'hello');
  setLimited(true);
  await app.say(main, 'big job');
  const start = requests.length;

  const run = await app.say(main, '-v "first"\nline two');
  assert.match(JSON.stringify(run), /已排隊（第 1 則）/);
  await app.say(main, 'second');
  // The very first message of a new conversation can be held as well.
  await app.say(fresh, 'brand new');
  assert.match(JSON.stringify(await app.say(main, 'q:list')), /繼續中斷的任務/);
  await wait(1500);
  assert.deepEqual(received(start), [], 'nothing may reach the model while limited');

  setLimited(false);
  await until(() => requests.length >= start + 4, 60_000);
  const got = received(start);
  assert.deepEqual(got.filter((t) => t !== 'brand new'), ['繼續', '-v "first"\nline two', 'second']);
  assert.ok(got.includes('brand new'));
  await wait(1000);
  assert.equal(requests.length, start + 4, 'nothing is sent twice');
});

test('codex exec is never intercepted', { timeout: 60_000 }, async () => {
  setLimited(true);
  await app.say(await app.thread(), 'limit again');
  const start = requests.length;
  // Fails because of the limit, exactly as it would without the plugin.
  const exec = promisify(execFile)(real, ['exec', '--skip-git-repo-check', 'from a script'], { env, cwd: work, timeout: 30_000 });
  exec.child.stdin.end();
  await assert.rejects(exec);
  assert.deepEqual(received(start), ['from a script']);
});

test('a closed terminal conversation still gets its messages', { timeout: 90_000 }, async () => {
  setLimited(false);
  // Let the previous test's watcher notice, so this conversation starts with usage.
  await until(() => !fs.existsSync(path.join(data, 'limit.json')), 20_000);
  const terminal = await new Client().init('codex-tui');
  const thread = await terminal.thread();
  await terminal.say(thread, 'hello');
  setLimited(true);
  await terminal.say(thread, 'big job');
  await terminal.say(thread, 'held in terminal');
  await terminal.say(thread, 'typo');
  assert.match(JSON.stringify(await terminal.say(thread, 'q:del')), /已刪除：typo/);
  terminal.child.kill();
  await new Promise((r) => terminal.child.on('exit', r));
  const start = requests.length;
  setLimited(false);
  await until(() => received(start).includes('held in terminal'), 40_000);
  assert.ok(received(start).includes('繼續'));
  assert.ok(!received(start).includes('typo'));
});

test('held messages survive restarting the app and go out without opening the conversation', { timeout: 90_000 }, async () => {
  setLimited(false);
  await until(() => !fs.existsSync(path.join(data, 'limit.json')), 20_000);
  const before = await new Client().init();
  const thread = await before.thread();
  await before.say(thread, 'hello');
  setLimited(true);
  await before.say(thread, 'big job');
  await before.say(thread, 'held in app');
  before.child.kill();
  await new Promise((r) => before.child.on('exit', r));
  const after = await new Client().init();
  const start = requests.length;
  setLimited(false);
  try {
    // The same two calls the desktop app makes when it gets this link.
    await until(() => opened().includes(`-g codex://threads/wake/${thread}`), 40_000);
    assert.deepEqual(received(start).filter((t) => t === 'held in app'), []);
    assert.notEqual((await after.call('thread/queue/list', { threadId: thread, limit: 1 })).data.length, 0);
    await after.call('thread/resume', { threadId: thread });
    await until(() => received(start).includes('held in app'), 20_000);
    await wait(1000);
    // Another conversation may be continued meanwhile, so only this one is counted.
    const mine = requests.slice(start).filter((r) => r.thread === thread).map((r) => r.text);
    assert.deepEqual(mine, ['繼續', 'held in app']);
  } finally { after.child.kill(); }
});

test('hidden app requests are not held', { timeout: 30_000 }, async () => {
  setLimited(true);
  const start = requests.length;
  const { thread } = await app.call('thread/start', { cwd: work, ephemeral: true });
  await app.say(thread.id, 'suggest a message');
  assert.deepEqual(received(start), ['suggest a message']);
});
