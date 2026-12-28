# Codex Auto Resume

[繁體中文](README.zh-TW.md)

When Codex runs out of usage, you don't have to wait at your desk. This plugin continues the same conversation after your limit resets. Messages you send in the meantime are held and sent in order. It works in the Codex CLI and the desktop app, on macOS and Linux.

```text
› also add tests
• Blocked by hook
└ Queued (#1). Sends automatically around 23:45. Type q:del to delete it or q:list to see all.
```

"Blocked by hook" is Codex's own label. It means the plugin is holding your message.

## Install

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
codex plugin marketplace add nashwu0117/codex-auto-resume --ref stable
```

```bash
codex plugin add codex-auto-resume@codex-auto-resume
```

Then run `codex` in a terminal. When you see "Hooks need review", check and trust the 3 hooks. This covers both the CLI and the app. Restart the app if it was open.

If you only have the app and no `codex` command, use this in place of `codex`:

```text
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex
```

## Use

Use Codex as usual. Once you are out of usage you can type:

| Type | What it does |
|---|---|
| `q:list` | Shows the messages waiting in this conversation |
| `q:del` | Deletes the newest one, for when you made a typo |
| `q:del 2` | Deletes number 2 in `q:list` |
| `q:clear` | Clears them and cancels the automatic continue |

None of these use any quota, and they work in both the CLI and the app.

If you carry on by hand before the reset, or buy credits and do so, no automatic "Continue" is sent. The plugin never spends your credits on its own.

## Queue box for the Codex app (macOS)

Once usage is gone, the app may turn off its send button, so messages never reach the plugin. "Codex Queue" puts a working input box in its place, so you type and press Enter as usual. Install the plugin first, then run:

```bash
sh ~/.codex/.tmp/marketplaces/codex-auto-resume/mac/install.sh
```

- It appears when you run out of usage, disappears when usage is back, and hides while you use other apps.
- Press Enter to queue a message, or Shift+Enter for a new line. ✕ deletes one, − hides the box for now.
- macOS asks you to allow Codex Queue under Privacy & Security → Accessibility. It is only used to line up with Codex's input box and to pick the conversation you are looking at. Without it the box still works, but you pick the conversation yourself.
- To bring it back after hiding it, switch to another app and back to Codex, or open Codex Queue in `~/Applications`.

It starts when you log in, and switches to the newest version Codex has downloaded the next time it starts, without another hook review. To remove it:

```bash
sh ~/.codex/.tmp/marketplaces/codex-auto-resume/mac/install.sh --remove
```

## Updates

Codex downloads new versions when it starts. It also requires you to approve a plugin again whenever its content changes, so "Hooks need review" appears once after each update. **The plugin does not run until you approve it.**

## Settings (optional)

Create `~/.codex/plugins/data/codex-auto-resume-codex-auto-resume/config.json`:

```json
{
  "autoContinue": true,
  "continueMessage": "Continue",
  "language": "en"
}
```

Set `autoContinue` to `false` to hold messages without continuing tasks. `language` is `en` or `zh`.

## Limits

- Your computer must be on and awake. If it sleeps, messages go out after it wakes.
- Closed conversations also carry on. On macOS the app loads its own conversations in the background, and starts if it was closed. CLI ones run in Codex's background service. On Linux, a closed app conversation waits until you open it.
- After a restart, the app may show "You're out of usage" and turn off its send button. The plugin cannot receive messages then; on macOS, use the queue box above. Messages held earlier are safe and still go out, even though the app no longer shows them.
- Only text is held. Attach images again.
- After a reboot, open Codex once so the plugin starts waiting again. With the macOS queue box installed, this happens by itself when you log in.
- It stops after 3 automatic continues in a row that get no answer.
- `codex exec`, the SDK and subagents are not affected.

The log is `watcher.log` in the folder above. Everything stays on your computer; the plugin collects nothing.

## Uninstall

```bash
codex plugin remove codex-auto-resume@codex-auto-resume
```

## Disclaimer

This is an unofficial personal project, not affiliated with OpenAI. It is free, provided as is, without any warranty, and you use it at your own risk. Continuing automatically means Codex works and uses quota while you are away, with whatever permissions that conversation already has. Check those permissions first.

## Development

```bash
npm test
```

```bash
npm run test:e2e
```

The second runs the real Codex against a fake model server in a temporary home, so it needs no account. Pushes to `main` reach users through the `stable` branch only after both pass. Bump `version` in `plugins/codex-auto-resume/.codex-plugin/plugin.json` to release.

[MIT License](LICENSE)
