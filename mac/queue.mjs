// What the Codex Queue box does behind the scenes. It uses the installed plugin's own code,
// so both always agree on how messages are stored. Prints one line of JSON.
//   state [usage]              conversations and everything waiting; with usage, also asks
//                              Codex whether you are out of usage right now, and makes
//                              sure something is waiting to send what is held
//   add <conversation> <text>  hold a message
//   remove <conversation> <id> delete one message, or the automatic continue ("resume")
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const NAME = 'codex-auto-resume';
const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const data = process.env.PLUGIN_DATA || path.join(home, 'plugins', 'data', `${NAME}-${NAME}`);

function installedPlugin() {
  if (process.env.PLUGIN_ROOT) return process.env.PLUGIN_ROOT;
  const root = path.join(home, 'plugins', 'cache', NAME, NAME);
  let versions = [];
  try { versions = fs.readdirSync(root).filter((v) => fs.existsSync(path.join(root, v, 'src', 'watcher.mjs'))); } catch {}
  versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return versions.length ? path.join(root, versions.at(-1)) : null;
}

// Recent conversations, newest first, from Codex itself.
function recentThreads(codex, timeout = 10_000) {
  return new Promise((resolve) => {
    if (!codex) return resolve([]);
    const child = spawn(codex, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (threads) => { clearTimeout(timer); child.kill(); resolve(threads); };
    const timer = setTimeout(() => finish([]), timeout);
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', () => finish([]));
    child.on('exit', () => finish([]));
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.id === 0) {
        send({ method: 'initialized' });
        send({ id: 1, method: 'thread/list', params: { limit: 30, sortKey: 'updated_at', archived: false } });
      } else if (message.id === 1) finish(message.result?.data ?? []);
    });
    send({ id: 0, method: 'initialize', params: { clientInfo: { name: NAME, title: 'Codex Queue', version: '1' }, capabilities: { experimentalApi: true } } });
  });
}

// The names shown in the app's sidebar. The last line for a conversation is its current name.
function names() {
  const found = new Map();
  try {
    for (const line of fs.readFileSync(path.join(home, 'session_index.jsonl'), 'utf8').split('\n')) {
      try { const { id, thread_name: name } = JSON.parse(line); if (name) found.set(id, name); } catch {}
    }
  } catch {}
  return found;
}

const short = (text, max) => {
  const line = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().replace(/\s+/g, ' ');
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

// Same rule as the plugin's hook: one watcher, and always the installed version.
async function keepWatching(store, root) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, '.codex-plugin', 'plugin.json'), 'utf8'));
  const running = store.watcher();
  if (running) {
    let command = '';
    try { command = execFileSync('ps', ['-o', 'command=', '-p', String(running.pid)], { encoding: 'utf8' }); } catch {}
    if (!command.includes('watcher.mjs')) {
      // After a reboot the old number may belong to some other program. Leave that one alone.
      fs.rmSync(path.join(data, 'watcher.lock'), { force: true });
    } else if (running.version === version) {
      return;
    } else {
      process.kill(running.pid, 'SIGTERM');
      for (let i = 0; i < 40 && store.watcherAlive(); i++) await new Promise((r) => setTimeout(r, 50));
    }
  }
  spawn(process.execPath, [path.join(root, 'src', 'watcher.mjs'), data], { detached: true, stdio: 'ignore', cwd: os.homedir() }).unref();
}

async function run([command, session, value]) {
  const wantsUsage = command === 'add' || session === 'usage';
  const root = installedPlugin();
  if (!root) return { error: 'plugin' };
  const load = (file) => import(pathToFileURL(path.join(root, 'src', file)));
  const [{ openStore }, { findCodex, hasPerson, originOf, readUsage }, { messages, when }] =
    await Promise.all(['store.mjs', 'codex.mjs', 'messages.mjs'].map(load));
  const store = openStore(data);
  const text = messages(store.config());

  if (command === 'remove') {
    if (value === 'resume') return { ok: store.clearInterrupted(session) };
    const item = store.queued(session).find(({ file }) => path.basename(file) === value);
    return { ok: Boolean(item && store.remove(item)) };
  }

  const codex = findCodex(store.limit()?.codex);
  const [threads, usage] = await Promise.all([
    recentThreads(codex),
    wantsUsage ? readUsage(codex) : null,
  ]);
  // Lets the plugin hold messages typed elsewhere too, even if it never saw the limit itself.
  if (usage?.allowed === false) store.setLimit({ hitAt: Date.now(), ...store.limit(), ...usage, codex, checkedAt: Date.now() });

  if (command === 'add') {
    if (!value?.trim()) return { ok: false };
    const thread = threads.find(({ id }) => id === session);
    store.enqueue(session, value, thread?.path ? originOf(thread.path) : 'app');
    await keepWatching(store, root);
    return { ok: true, when: usage.allowed ? null : when(text, usage.resetAt ?? store.limit()?.resetAt) };
  }

  // The box asks at login, so messages held before a reboot go out without opening Codex.
  if (session === 'usage' && store.sessions().length) await keepWatching(store, root);

  const known = names();
  const title = (id, thread) => short(known.get(id) || thread?.name || thread?.preview || id, 40);
  const conversations = threads
    .filter((thread) => hasPerson(originOf(thread.path)))
    .map((thread) => ({ id: thread.id, name: known.get(thread.id) || thread.name, title: title(thread.id, thread), folder: path.basename(thread.cwd || '') }));
  const waiting = store.sessions().flatMap((id) => {
    const thread = threads.find((t) => t.id === id);
    const items = store.queued(id).map((item) => ({ id: path.basename(item.file), text: short(item.text, 60) }));
    if (store.isInterrupted(id)) items.unshift({ id: 'resume', text: text.resume });
    return items.map((item) => ({ ...item, session: id, title: title(id, thread) }));
  });
  const { resetAt = null } = store.limit() ?? {};
  return {
    zh: text === messages({ language: 'zh' }),
    conversations,
    waiting,
    // null when Codex did not say; paid credits keep the app usable.
    limited: typeof usage?.allowed === 'boolean' ? !usage.allowed && !usage.credits : null,
    resetAt,
    when: when(text, resetAt),
  };
}

run(process.argv.slice(2)).then(
  (result) => console.log(JSON.stringify(result)),
  (error) => console.log(JSON.stringify({ error: error.message })),
);
