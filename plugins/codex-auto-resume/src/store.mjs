// State lives in plain files so that several hook processes can write at once.
import fs from 'node:fs';
import path from 'node:path';

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};
const list = (dir) => {
  try { return fs.readdirSync(dir).filter((f) => !f.startsWith('.')).sort(); } catch { return []; }
};
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), `.${process.pid}-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
};
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

export function openStore(dir) {
  const at = (...p) => path.join(dir, ...p);
  const safe = (session) => {
    if (!/^[\w-]+$/.test(session)) throw new Error('unexpected session id');
    return session;
  };
  const queueDir = (s) => at('queue', safe(s));
  const interruptedFile = (s) => at('interrupted', `${safe(s)}.json`);
  const attemptsFile = (s) => at('attempts', `${safe(s)}.json`);
  const lockFile = at('watcher.lock');
  let last = 0;

  const store = {
    dir,

    // Messages held for a conversation, oldest first.
    enqueue(session, text, origin = 'app') {
      last = Math.max(Date.now(), last + 1);
      const name = `${last}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.json`;
      writeJson(path.join(queueDir(session), name), { text, origin, at: last });
    },
    queued(session) {
      return list(queueDir(session)).flatMap((name) => {
        const file = path.join(queueDir(session), name);
        const data = readJson(file);
        return data ? [{ session, file, ...data }] : [];
      });
    },
    clear(session) {
      const n = store.queued(session).length;
      fs.rmSync(queueDir(session), { recursive: true, force: true });
      return n;
    },

    remove(item) {
      if (!store.claim(item)) return false;
      store.delivered(item);
      return true;
    },

    // A claimed message is never sent twice, even if this process dies right after.
    claim(item) {
      const claimed = at('sending', path.basename(item.file));
      fs.mkdirSync(path.dirname(claimed), { recursive: true, mode: 0o700 });
      try { fs.renameSync(item.file, claimed); return true; } catch { return false; }
    },
    unclaim(item) {
      fs.mkdirSync(path.dirname(item.file), { recursive: true, mode: 0o700 });
      fs.renameSync(at('sending', path.basename(item.file)), item.file);
    },
    delivered(item) { fs.rmSync(at('sending', path.basename(item.file)), { force: true }); },

    // Conversations stopped in the middle of a task by the limit.
    markInterrupted(session, origin = 'app') { writeJson(interruptedFile(session), { origin, at: Date.now() }); },
    interruptedOrigin: (session) => readJson(interruptedFile(session))?.origin,
    clearInterrupted(session) {
      if (!fs.existsSync(interruptedFile(session))) return false;
      fs.rmSync(interruptedFile(session), { force: true });
      return true;
    },
    isInterrupted: (session) => fs.existsSync(interruptedFile(session)),

    // Automatic continues sent since the conversation last got a real answer.
    attempts: (session) => readJson(attemptsFile(session)) ?? { count: 0, at: 0 },
    addAttempt(session) {
      writeJson(attemptsFile(session), { count: store.attempts(session).count + 1, at: Date.now() });
    },
    resetAttempts(session) { fs.rmSync(attemptsFile(session), { force: true }); },

    sessions() {
      const waiting = list(at('queue')).filter((s) => store.queued(s).length);
      const interrupted = list(at('interrupted')).map((f) => f.replace(/\.json$/, ''));
      return [...new Set([...interrupted, ...waiting])];
    },

    // Present while Codex is known to be out of usage.
    limit: () => readJson(at('limit.json')),
    setLimit(patch) { writeJson(at('limit.json'), { ...store.limit(), ...patch }); },
    clearLimit() { fs.rmSync(at('limit.json'), { force: true }); },

    config: () => readJson(at('config.json')) ?? {},

    // One watcher at a time; a lock left by a dead process is taken over.
    watcher() {
      const lock = readJson(lockFile);
      return lock?.pid && alive(lock.pid) ? lock : null;
    },
    watcherAlive: () => Boolean(store.watcher()),
    lock(version) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (let i = 0; i < 2; i++) {
        try {
          fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, version }), { flag: 'wx', mode: 0o600 });
          return true;
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          if (store.watcherAlive()) return false;
          fs.rmSync(lockFile, { force: true });
        }
      }
      return false;
    },
    unlock() { if (readJson(lockFile)?.pid === process.pid) fs.rmSync(lockFile, { force: true }); },

    log(line) {
      const file = at('watcher.log');
      try { if (fs.statSync(file).size > 200_000) fs.renameSync(file, `${file}.old`); } catch {}
      fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
    },
  };
  return store;
}
