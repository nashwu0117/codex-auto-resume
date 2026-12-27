// Entry point for every Codex hook event. Any failure here lets Codex carry on as usual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCodex, isInteractive, readUsage } from './codex.mjs';
import { messages, when } from './messages.mjs';
import { openStore } from './store.mjs';

const LIMIT_ERROR = /hit your usage limit/i;
const FRESH = 30_000;

const dataDir = process.env.PLUGIN_DATA
  || path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugins', 'data', 'codex-auto-resume');

function startWatcher(store) {
  if (store.watcherAlive()) return;
  const script = fileURLToPath(new URL('./watcher.mjs', import.meta.url));
  spawn(process.execPath, [script, dataDir], { detached: true, stdio: 'ignore', cwd: os.homedir() }).unref();
}

const block = (reason) => process.stdout.write(JSON.stringify({ decision: 'block', reason }));

// Repeated prompts within a few seconds reuse the last answer.
async function currentUsage(store, limit) {
  const now = Date.now();
  if (limit.allowed === false && now - limit.checkedAt < FRESH && limit.resetAt > now) return limit;
  const usage = await readUsage(findCodex(limit.codex));
  if (usage.allowed === false) store.setLimit({ ...usage, checkedAt: now });
  return usage;
}

async function onPrompt(store, event) {
  const session = event.session_id;
  const command = event.prompt.trim().toLowerCase();
  const text = messages(store.config());

  if (command === 'q:clear') {
    const count = store.clear(session);
    return block(text.cleared(count, store.clearInterrupted(session)));
  }
  if (command === 'q:list') {
    const lines = store.queued(session).map((item) => item.text.replace(/\s+/g, ' ').slice(0, 80));
    if (store.isInterrupted(session)) lines.unshift(text.resume);
    if (!lines.length) return block(text.empty);
    const numbered = lines.map((line, i) => `${i + 1}. ${line}`).join('\n');
    return block(`${text.list(when(text, store.limit()?.resetAt))}\n${numbered}`);
  }

  const limit = store.limit();
  if (!limit || !command) return;
  const usage = await currentUsage(store, limit);
  if (usage.allowed === false && !usage.credits) {
    store.enqueue(session, event.prompt);
    startWatcher(store);
    return block(text.held(store.queued(session).length, when(text, usage.resetAt)));
  }
  // The user is carrying on by hand, so there is nothing left to continue.
  store.clearInterrupted(session);
  if (store.sessions().length) startWatcher(store);
  else if (usage.allowed) store.clearLimit();
}

function onModelRequest(store, event) {
  const session = event.session_id;
  if (event.thread_id && event.thread_id !== session) return;
  if (event.status === 'completed') {
    store.clearInterrupted(session);
    store.resetAttempts(session);
  } else if (event.status === 'failed' && LIMIT_ERROR.test(event.error ?? '')) {
    if (!isInteractive(event.transcript_path)) return;
    if (store.config().autoContinue !== false) store.markInterrupted(session);
    store.setLimit({ hitAt: Date.now(), codex: findCodex() });
    startWatcher(store);
  }
}

async function main() {
  const event = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (event.agent_id) return;
  const store = openStore(dataDir);
  switch (event.hook_event_name) {
    case 'SessionStart':
      if (store.sessions().length) startWatcher(store);
      break;
    case 'UserPromptSubmit':
      if (isInteractive(event.transcript_path)) await onPrompt(store, event);
      break;
    case 'PostModelRequest':
      onModelRequest(store, event);
      break;
  }
}

main().catch((error) => {
  try { openStore(dataDir).log(`hook: ${error.stack}`); } catch {}
});
