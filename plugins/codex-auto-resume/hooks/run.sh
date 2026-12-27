#!/bin/sh
# Finds Node.js 18+ and hands the hook event to src/hook.mjs.
# Desktop apps start with a short PATH, so common install locations are checked too.
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 0

try() {
  [ -x "$1" ] || return 1
  "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' 2>/dev/null || return 1
  exec "$1" "$root/src/hook.mjs"
}

try "$(command -v node 2>/dev/null)"
for node in \
  /opt/homebrew/bin/node \
  /usr/local/bin/node \
  /usr/bin/node \
  "$HOME"/.volta/bin/node \
  "$HOME"/.nvm/versions/node/*/bin/node \
  "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node \
  /Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node
do
  try "$node"
done

# No Node.js: stay out of the way, but say so once per session.
case $(cat) in
  *'"SessionStart"'*) echo '{"systemMessage":"Codex Auto Resume needs Node.js 18 or newer and is not running."}' ;;
esac
exit 0
