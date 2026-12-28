import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const plugin = fileURLToPath(new URL('../plugins/codex-auto-resume/', import.meta.url));
// Tests must never reach the real desktop app, so its link opener is always a stand-in.
const opener = fs.mkdtempSync(path.join(os.tmpdir(), 'car-'));
const openLog = path.join(opener, 'open.log');
process.env.CODEX_AUTO_RESUME_OPEN = path.join(opener, 'open');
fs.writeFileSync(process.env.CODEX_AUTO_RESUME_OPEN, `#!/bin/sh\necho "$*" >> '${openLog}'\n`, { mode: 0o755 });
export const opened = () => { try { return fs.readFileSync(openLog, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'car-'));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(check, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${check}`);
    await wait(50);
  }
}

// A stand-in for the codex binary: usage comes from usage.json, sends go to sent.log.
export function fakeCodex() {
  const dir = tmp();
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require('fs'); const dir = ${JSON.stringify(dir)};
if (process.argv[2] === 'queue') {
  if (fs.existsSync(dir + '/broken')) { console.error('no such thread'); process.exit(1); }
  const arg = (n) => process.argv.find((a) => a.startsWith('--' + n + '=')).slice(n.length + 3);
  fs.appendFileSync(dir + '/sent.log', JSON.stringify([arg('thread'), arg('message'), ...(process.argv.includes('--resume') ? ['resume'] : [])]) + '\\n');
} else if (process.argv[3] === 'daemon') {
  fs.appendFileSync(dir + '/service.log', '.');
} else {
  fs.appendFileSync(dir + '/reads.log', '.');
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l);
    if (m.id === undefined) return;
    const result = m.id === 0 ? {} : m.method === 'thread/list' ? { data: JSON.parse(fs.readFileSync(dir + '/threads.json')) } : JSON.parse(fs.readFileSync(dir + '/usage.json'));
    setTimeout(() => console.log(JSON.stringify({ id: m.id, result })), m.id && fs.existsSync(dir + '/slow') ? 500 : 0);
  });
}
`, { mode: 0o755 });
  const lines = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  const codex = {
    bin,
    usage(allowed, { resetsIn = 3600, credits = false } = {}) {
      const file = path.join(dir, 'usage.json');
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(allowed === null ? {} : {
        ordinaryUsageAllowed: allowed,
        rateLimits: {
          primary: { usedPercent: allowed ? 3 : 100, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + resetsIn },
          secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 99_999 },
          credits: { hasCredits: credits, unlimited: false },
        },
      }));
      fs.renameSync(`${file}.tmp`, file);
    },
    threads(list) { fs.writeFileSync(path.join(dir, 'threads.json'), JSON.stringify(list)); },
    slowUsage() { fs.writeFileSync(path.join(dir, 'slow'), ''); },
    breakQueue(on) { on ? fs.writeFileSync(path.join(dir, 'broken'), '') : fs.rmSync(path.join(dir, 'broken')); },
    sent: () => lines('sent.log').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    serviceStarts: () => lines('service.log').length,
    reads: () => lines('reads.log').length,
  };
  codex.usage(false);
  codex.threads([]);
  return codex;
}

// Runs the hook the way Codex does and returns its parsed output (or null).
export function runHook(event, { data, codex, env = {} }) {
  return new Promise((resolve, reject) => {
    const child = execFile('sh', [path.join(plugin, 'hooks/run.sh')], {
      env: { ...process.env, PLUGIN_DATA: data, CODEX_AUTO_RESUME_CODEX: codex.bin, LC_ALL: 'zh_TW.UTF-8', ...env },
    }, (error, stdout) => (error ? reject(error) : resolve(stdout ? JSON.parse(stdout) : null)));
    child.stdin.end(JSON.stringify(event));
  });
}

// Matches on the private data folder, so only this test's own watcher is stopped.
export function killWatcher(data) {
  try { execFileSync('pkill', ['-f', `watcher.mjs ${data}`]); } catch {}
}
