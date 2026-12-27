import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { originOf, parseUsage, readUsage } from '../plugins/codex-auto-resume/src/codex.mjs';
import { messages, when } from '../plugins/codex-auto-resume/src/messages.mjs';
import { fakeCodex, tmp } from './helpers.mjs';

// Shape recorded from codex-cli 0.177.4.
const recorded = (primary, secondary) => ({
  ordinaryUsageAllowed: false,
  rateLimits: {
    limitId: 'codex',
    primary: { usedPercent: primary, windowDurationMins: 300, resetsAt: 1000 },
    secondary: { usedPercent: secondary, windowDurationMins: 10080, resetsAt: 9000 },
    credits: { hasCredits: false, unlimited: false, balance: '0' },
    spendControlReached: false,
    rateLimitReachedType: 'rate_limit_reached',
  },
  rateLimitUpsell: { reset_at: 1000 },
});

test('the reset time comes from the exhausted window, the later one if both are', () => {
  assert.deepEqual(parseUsage(recorded(100, 47)), { allowed: false, credits: false, resetAt: 1_000_000 });
  assert.equal(parseUsage(recorded(100, 100)).resetAt, 9_000_000);
});

test('an unfamiliar answer means unknown, not blocked', () => {
  assert.equal(parseUsage({}).allowed, null);
  assert.equal(parseUsage(undefined).allowed, null);
});

test('readUsage talks to app-server and survives a missing binary', async () => {
  const codex = fakeCodex();
  assert.equal((await readUsage(codex.bin)).allowed, false);
  assert.equal((await readUsage('/nope/codex')).allowed, null);
  assert.equal((await readUsage(null)).allowed, null);
});

test('conversations are told apart by who started them', () => {
  const file = path.join(tmp(), 't.jsonl');
  const check = (payload) => {
    fs.writeFileSync(file, `${JSON.stringify({ type: 'session_meta', payload })}\n`);
    return originOf(file);
  };
  assert.equal(check({ originator: 'Codex Desktop', source: 'vscode' }), 'app');
  assert.equal(check({ originator: 'codex-tui', source: 'vscode' }), 'cli');
  assert.equal(check({ originator: 'codex_exec', source: 'exec' }), 'script');
  assert.equal(check({ originator: 'codex_sdk_ts', source: 'exec' }), 'script');
  assert.equal(originOf('/nope'), 'app');
  assert.equal(originOf(null), 'hidden');
});

test('times read naturally in both languages', () => {
  const now = new Date(2026, 11, 27, 22, 0).getTime();
  const zh = messages({ language: 'zh' });
  assert.equal(when(zh, new Date(2026, 11, 27, 23, 59).getTime(), now), '預計 23:59 ');
  assert.equal(when(zh, new Date(2027, 0, 2, 3, 5).getTime(), now), '預計 1/2 03:05 ');
  assert.equal(when(messages({ language: 'en' }), null, now), 'when your usage resets');
});
