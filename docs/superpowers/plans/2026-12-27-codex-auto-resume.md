# codex-auto-resume Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A Codex plugin that resumes limited tasks and holds messages until usage returns.
**Architecture:** `hooks/run.sh` finds Node and runs `src/hook.mjs`, which records state as files in `PLUGIN_DATA` and starts one detached `src/watcher.mjs`. The watcher polls usage through `codex app-server` and delivers with `codex queue`.
**Tech Stack:** POSIX sh, Node 18+ standard library, `node:test`.
**Spec:** docs/superpowers/specs/2026-12-27-codex-auto-resume-design.md

## Global Constraints
- No dependencies. macOS and Linux. The plugin lives in `plugins/codex-auto-resume/`; nothing else ships.
- Hooks fail open: any internal error lets the user's message through.
- Never spend credits automatically; the watcher waits for `ordinaryUsageAllowed`.

## Review Focus
- Two prompts sent at the same moment: both are kept, in order.
- First message of a brand-new conversation is held: it is still delivered.
- Message starting with `-` or containing quotes/newlines: delivered verbatim.
- `codex exec` while limited: never intercepted.
- Watcher killed or computer rebooted: the next Codex session restarts it.

### Task 1: State store — `src/store.mjs`, `tests/store.test.mjs`
`openStore(dir)` → `enqueue(session,text)`, `queued(session)`, `clear(session)`, `markInterrupted(session)`, `clearInterrupted(session)`, `isInterrupted(session)`, `sessions()`, `claim(item)`/`unclaim(item)`, `limit()`, `setLimit(patch)`, `clearLimit()`, `lock()`/`unlock()`/`watcherAlive()`.
- [ ] Failing tests: order, per-session isolation, clear, claim/unclaim, stale lock takeover. Implement. Pass.

### Task 2: Codex access — `src/codex.mjs`, `tests/codex.test.mjs`
`parseUsage(result)` → `{allowed: boolean|null, credits: boolean, resetAt: ms|null}`; `readUsage(codex)`; `queueMessage(codex, session, text)`; `findCodex()`; `isInteractive(transcriptPath)`.
- [ ] Failing tests on the recorded real response, both windows exhausted (later reset wins), unknown shape → `allowed: null`. Implement. Pass.

### Task 3: Hook — `src/hook.mjs`, `src/messages.mjs`, `hooks/*`, `tests/hook.test.mjs`
- [ ] Failing tests through `run.sh` with a fake codex: hold, allow, unknown usage, `q:list`, `q:clear`, limit failure recorded, success clears it, subagent and exec ignored. Implement. Pass.

### Task 4: Watcher — `src/watcher.mjs`, `tests/watcher.test.mjs`
- [ ] Failing tests with a fake codex: waits then delivers "continue" first and messages in order, retry after failure, single instance, 3-attempt stop. Implement. Pass.

### Task 5: Real Codex — `tests/e2e.test.mjs`
- [ ] Isolated `CODEX_HOME`, fake model server, plugin installed from a marketplace: every Review Focus line plus the full limit → hold → reset → deliver flow.

### Task 6: Release — README (繁中/English), LICENSE, `.github/workflows/ci.yml`
- [ ] CI runs all tests on macOS and Linux; on `main` it fast-forwards `stable` only after they pass. Publish, install from GitHub in an isolated home, verify.
