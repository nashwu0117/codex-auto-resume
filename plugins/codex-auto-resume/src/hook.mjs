// Entry point for every Codex hook event. Any failure here lets Codex carry on as usual.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCodex, hasPerson, originOf, readUsage } from './codex.mjs';
import { messages, when } from './messages.mjs';
import { openStore } from './store.mjs';

const LIMIT_ERROR = /hit your usage limit/i;
const FRESH = 30_000;

const dataDir = process.env.PLUGIN_DATA
  || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugins', 'data', 'codex-auto-resume');

// After an update the old watcher is replaced, so fixes take effect right away.
async function stopOldWatcher(store, pid) {
  const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  if (!command.includes('watcher.mjs')) return;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 20 && store.watcherAlive(); i++) await new Promise((r) => setTimeout(r, 50));
}

async function startWatcher(store) {
  const running = store.watcher();
  if (running?.version === version) return;
  if (running) await stopOldWatcher(store, running.pid);
  const script = fileURLToPath(new URL('./watcher.mjs', import.meta.url));
  spawn(process.execPath, [script, dataDir], { detached: true, stdio: 'ignore', cwd: os.homedir() }).unref();
}

const { version } = JSON.parse(fs.readFileSync(new URL('../.codex-plugin/plugin.json', import.meta.url), 'utf8'));
const block = (reason) => process.stdout.write(JSON.stringify({ decision: 'block', reason }));

// Repeated prompts within a few seconds reuse the last answer.
async function currentUsage(store, limit) {
  const now = Date.now();
  if (limit.allowed === false && now - limit.checkedAt < FRESH && limit.resetAt > now) return limit;
  const usage = await readUsage(findCodex(limit.codex));
  if (usage.allowed === false) store.setLimit({ ...usage, checkedAt: now });
  return usage;
}

// Everything waiting in one conversation, in the order and numbering q:list shows.
function waiting(store, session, text) {
  // The app writes links as [url](url); showing them once is easier to recognize.
  const preview = (message) => message.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().replace(/\s+/g, ' ').slice(0, 80);
  const items = store.queued(session).map((item) => ({
    line: preview(item.text),
    remove: () => store.remove(item),
  }));
  if (store.isInterrupted(session)) {
    items.unshift({ line: text.resume, remove: () => store.clearInterrupted(session) });
  }
  return items;
}

async function onPrompt(store, event, origin) {
  const session = event.session_id;
  const command = event.prompt.trim().toLowerCase().replace('：', ':');
  const text = messages(store.config());

  if (command === 'q:clear') {
    const count = store.clear(session);
    return block(text.cleared(count, store.clearInterrupted(session)));
  }
  if (command === 'q:list') {
    const items = waiting(store, session, text);
    if (!items.length) return block(text.empty);
    const numbered = items.map(({ line }, i) => `${i + 1}. ${line}`).join('\n');
    return block(`${text.list(when(text, store.limit()?.resetAt))}\n${numbered}`);
  }

  // Without a number it deletes the newest one, which is usually the typo.
  const del = command.match(/^q:del(?:ete)?(?:\s*(\d+))?$/);
  if (del) {
    const items = waiting(store, session, text);
    if (!items.length) return block(text.empty);
    const number = Number(del[1] ?? items.length);
    const item = items[number - 1];
    return block(item?.remove() ? text.deleted(item.line) : text.noSuch(number));
  }

  const limit = store.limit();
  if (!limit || !command) return;
  const usage = await currentUsage(store, limit);
  if (usage.allowed === false && !usage.credits) {
    store.enqueue(session, event.prompt, origin);
    await startWatcher(store);
    return block(text.held(store.queued(session).length, when(text, usage.resetAt)));
  }
  // The user is carrying on by hand, so there is nothing left to continue.
  store.clearInterrupted(session);
  if (store.sessions().length) await startWatcher(store);
  else if (usage.allowed) store.clearLimit();
}

async function onModelRequest(store, event, origin) {
  const session = event.session_id;
  if (event.thread_id && event.thread_id !== session) return;
  if (event.status === 'completed') {
    store.clearInterrupted(session);
    store.resetAttempts(session);
  } else if (event.status === 'failed' && LIMIT_ERROR.test(event.error ?? '')) {
    if (store.config().autoContinue !== false) store.markInterrupted(session, origin);
    store.setLimit({ hitAt: Date.now(), codex: findCodex() });
    await startWatcher(store);
  }
}

async function main() {
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (event.agent_id) return;
  const origin = originOf(event.transcript_path);
  if (!hasPerson(origin)) return;
  const store = openStore(dataDir);
  switch (event.hook_event_name) {
    case 'SessionStart':
      if (store.sessions().length) await startWatcher(store);
      break;
    case 'UserPromptSubmit':
      await onPrompt(store, event, origin);
      break;
    case 'PostModelRequest':
      await onModelRequest(store, event, origin);
      break;
  }
}

main().catch((error) => {
  try { openStore(dataDir).log(`hook: ${error.stack}`); } catch {}
});
