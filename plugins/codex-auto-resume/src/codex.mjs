// Everything that talks to the Codex binary.
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const APP = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';

const executable = (file) => {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
};

// Prefer the Codex that is running this hook, so the versions always match.
export function findCodex(preferred) {
  const override = process.env.CODEX_AUTO_RESUME_CODEX;
  if (override) return override;
  if (preferred && executable(preferred)) return preferred;
  let pid = process.ppid;
  for (let i = 0; i < 6 && pid > 1; i++) {
    try {
      const out = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8' }).trim();
      const [, parent, command] = out.match(/^(\d+)\s+(.*)$/);
      if (path.basename(command) === 'codex' && path.isAbsolute(command) && executable(command)) return command;
      pid = Number(parent);
    } catch { break; }
  }
  const dirs = [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin'];
  return [...dirs.filter(Boolean).map((d) => path.join(d, 'codex')), APP].find(executable) ?? null;
}

// allowed is null when Codex did not say; resetAt is in milliseconds.
export function parseUsage(result) {
  const main = result?.rateLimits;
  if (!main) return { allowed: null, credits: false, resetAt: null };
  const allowed = typeof result.ordinaryUsageAllowed === 'boolean'
    ? result.ordinaryUsageAllowed
    : !main.rateLimitReachedType && main.spendControlReached !== true;
  const resets = [main.primary, main.secondary]
    .filter((w) => w && w.usedPercent >= 100 && w.resetsAt)
    .map((w) => w.resetsAt * 1000);
  const fallback = result.rateLimitUpsell?.reset_at;
  return {
    allowed,
    credits: Boolean(main.credits?.hasCredits || main.credits?.unlimited),
    resetAt: resets.length ? Math.max(...resets) : fallback ? fallback * 1000 : null,
  };
}

// Asks Codex itself; this does not use any quota.
export function readUsage(codex, timeout = 10_000) {
  return new Promise((resolve) => {
    const unknown = parseUsage(null);
    if (!codex) return resolve(unknown);
    const child = spawn(codex, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (usage) => {
      clearTimeout(timer);
      child.kill();
      resolve(usage);
    };
    const timer = setTimeout(() => finish(unknown), timeout);
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', () => finish(unknown));
    child.on('exit', () => finish(unknown));
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.id === 0) {
        send({ method: 'initialized' });
        send({ id: 1, method: 'account/rateLimits/read' });
      } else if (message.id === 1) finish(parseUsage(message.result));
    });
    send({
      id: 0,
      method: 'initialize',
      params: {
        clientInfo: { name: 'codex-auto-resume', title: 'Codex Auto Resume', version: '1' },
        capabilities: { experimentalApi: true },
      },
    });
  });
}

// Codex starts the message within seconds if the conversation is open, otherwise the
// next time it is opened. With resume, Codex's background service opens it right away;
// if it is already open somewhere, Codex refuses that part and nothing is sent twice.
export function queueMessage(codex, session, text, { resume = false } = {}) {
  return new Promise((resolve) => {
    const args = ['queue', ...(resume ? ['--resume'] : []), `--thread=${session}`, `--message=${text}`];
    execFile(codex, args, { timeout: 60_000 }, (error, _out, stderr) => {
      resolve(error ? { ok: false, error: (stderr || error.message).trim().slice(0, 300) } : { ok: true });
    });
  });
}

// Asks the desktop app to load a conversation that has something queued, which starts it.
// This is the app's own link for that. It opens the app if needed and stays in the background.
export function wakeApp(session) {
  const open = process.env.CODEX_AUTO_RESUME_OPEN || (process.platform === 'darwin' ? '/usr/bin/open' : null);
  if (!open) return Promise.resolve();
  return new Promise((resolve) => {
    execFile(open, ['-g', `codex://threads/wake/${encodeURIComponent(session)}`], { timeout: 30_000 }, () => resolve());
  });
}

// The background service that terminal conversations already run in.
export function startService(codex) {
  return new Promise((resolve) => {
    execFile(codex, ['app-server', 'daemon', 'start'], { timeout: 30_000 }, () => resolve());
  });
}

// Who is behind a conversation: 'cli', 'app', 'script' (codex exec and the SDK, nobody is
// typing) or 'hidden' (the app's own background requests, which are never saved to disk).
export function originOf(transcript) {
  if (!transcript) return 'hidden';
  let head = '';
  try {
    const fd = fs.openSync(transcript, 'r');
    const buffer = Buffer.alloc(16_384);
    head = buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, buffer.length, 0)).split('\n')[0];
    fs.closeSync(fd);
  } catch { return 'app'; }
  if (/"originator":\s*"codex_(exec|sdk\w*)"|"source":\s*"exec"/.test(head)) return 'script';
  return /"originator":\s*"codex(-tui|_cli\w*)"/.test(head) ? 'cli' : 'app';
}

export const hasPerson = (origin) => origin === 'cli' || origin === 'app';
