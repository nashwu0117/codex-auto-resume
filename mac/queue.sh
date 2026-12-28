#!/bin/sh
# Finds Node.js 18+ for queue.mjs. Apps opened from Finder have a short PATH.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1

for node in \
  "$(command -v node 2>/dev/null)" \
  /opt/homebrew/bin/node \
  /usr/local/bin/node \
  "$HOME"/.volta/bin/node \
  "$HOME"/.nvm/versions/node/*/bin/node \
  "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node \
  /Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node
do
  [ -x "$node" ] || continue
  "$node" -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' 2>/dev/null || continue
  exec "$node" "$here/queue.mjs" "$@"
done
echo '{"error":"node"}'
