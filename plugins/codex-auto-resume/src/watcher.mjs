// Waits in the background until usage is back, then delivers what was held.
import { findCodex, queueMessage, readUsage } from './codex.mjs';
import { messages } from './messages.mjs';
import { openStore } from './store.mjs';

const seconds = (name, fallback) => 1000 * (Number(process.env[name]) || fallback);
const POLL = seconds('CODEX_AUTO_RESUME_POLL', 300);
const RETRY = seconds('CODEX_AUTO_RESUME_RETRY', 30);
const BACKOFF = seconds('CODEX_AUTO_RESUME_BACKOFF', 600);
const TICK = Math.min(10_000, RETRY);
const MAX_ATTEMPTS = 3;
const MAX_FAILURES = 5;

const store = openStore(process.argv[2]);
const failures = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Short ticks keep the wait correct after the computer sleeps.
async function waitUntil(time) {
  while (Date.now() < time && store.sessions().length) {
    await sleep(Math.min(TICK, Math.max(0, time - Date.now())));
  }
}

async function send(codex, session, text) {
  const result = await queueMessage(codex, session, text);
  if (result.ok) failures.delete(session);
  else {
    failures.set(session, (failures.get(session) ?? 0) + 1);
    store.log(`could not deliver to ${session}: ${result.error}`);
  }
  return result.ok;
}

// Returns true when something is still waiting.
async function deliver(codex, session) {
  if (store.isInterrupted(session)) {
    const { count, at } = store.attempts(session);
    if (count >= MAX_ATTEMPTS) {
      store.clearInterrupted(session);
      store.log(`stopped continuing ${session} after ${count} attempts without an answer`);
    } else if (Date.now() < at + count * BACKOFF) {
      return true;
    } else if (store.clearInterrupted(session)) {
      const text = store.config().continueMessage || messages(store.config()).continue;
      if (!(await send(codex, session, text))) {
        store.markInterrupted(session);
        return true;
      }
      store.addAttempt(session);
      store.log(`continued ${session}`);
    }
  }
  for (const item of store.queued(session)) {
    if (!store.claim(item)) continue;
    if (!(await send(codex, session, item.text))) {
      store.unclaim(item);
      return true;
    }
    store.delivered(item);
    store.log(`sent a queued message to ${session}`);
  }
  return false;
}

async function run() {
  // Forget the limit once usage is back, unless it was hit again meanwhile.
  const forget = (hitAt) => { if (store.limit()?.hitAt === hitAt) store.clearLimit(); };
  let unknown = 0;
  while (store.sessions().length) {
    const codex = findCodex(store.limit()?.codex);
    const usage = await readUsage(codex);
    unknown = usage.allowed === null ? unknown + 1 : 0;
    if (usage.allowed !== null) {
      store.setLimit({ allowed: usage.allowed, credits: usage.credits, resetAt: usage.resetAt, checkedAt: Date.now() });
    }
    const resetAt = store.limit()?.resetAt;
    // If Codex keeps not answering, trust the last reset time it gave.
    const ready = usage.allowed || (unknown >= 3 && resetAt && Date.now() > resetAt + 60_000);

    if (codex && ready) {
      const hitAt = store.limit()?.hitAt;
      let waiting = false;
      for (const session of store.sessions()) {
        if ((failures.get(session) ?? 0) >= MAX_FAILURES) continue;
        if (await deliver(codex, session)) waiting = true;
      }
      if (!waiting) return forget(hitAt);
      await waitUntil(Date.now() + RETRY);
    } else {
      const now = Date.now();
      const reset = resetAt > now ? resetAt + 5_000 : now + (unknown ? RETRY : POLL);
      await waitUntil(Math.min(Math.max(reset, now + TICK), now + POLL));
    }
  }
}

async function main() {
  const pending = () => store.sessions().some((s) => (failures.get(s) ?? 0) < MAX_FAILURES);
  // Checking again after unlocking catches a message saved at the last moment.
  do {
    if (!store.lock()) return;
    try {
      await run();
    } finally {
      store.unlock();
    }
  } while (pending());
}

process.on('SIGTERM', () => { store.unlock(); process.exit(0); });
main().catch((error) => store.log(`watcher: ${error.stack}`));
