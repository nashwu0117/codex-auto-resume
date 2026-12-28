#!/bin/sh
# Installs "Codex Queue.app" in ~/Applications and starts it at login. Run it again to repair it.
#   install.sh --remove   removes both
set -e
[ "$(uname)" = Darwin ] || { echo 'Codex Queue is for macOS only.'; exit 1; }
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
id=io.github.nashwu0117.codex-queue
app="$HOME/Applications/Codex Queue.app"
login="$HOME/Library/LaunchAgents/$id.plist"

stop() { pkill -f "^$app/Contents/MacOS/applet" || true; }

if [ "$1" = --remove ]; then
  stop
  rm -rf "$app" "$login"
  echo 'Removed Codex Queue.'
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Codex keeps a copy of this repository up to date; the app prefers it and falls back to its own.
# This part stays the same between updates, so macOS keeps the permission you gave the app.
cat > "$work/main.js" <<'JS'
ObjC.import('Foundation');
let queue;
function run() {
  const own = `${ObjC.unwrap($.NSBundle.mainBundle.resourcePath)}/mac`;
  const latest = `${ObjC.unwrap($.NSHomeDirectory())}/.codex/.tmp/marketplaces/codex-auto-resume/mac`;
  const read = (folder) => ObjC.unwrap(
    $.NSString.stringWithContentsOfFileEncodingError(`${folder}/panel.js`, $.NSUTF8StringEncoding, null));
  const folder = read(latest) ? latest : own;
  queue = (0, eval)(`${read(folder)}\n;codexQueue`)(folder);
  queue.start();
}
function reopen() { queue.reopen(); }
function idle() { return 3600; }
JS
osacompile -s -l JavaScript -o "$work/Codex Queue.app" "$work/main.js"
info="$work/Codex Queue.app/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string "$id" "$info"
plutil -replace LSUIElement -bool true "$info"
mkdir "$work/Codex Queue.app/Contents/Resources/mac"
cp "$here/panel.js" "$here/queue.sh" "$here/queue.mjs" "$work/Codex Queue.app/Contents/Resources/mac/"
codesign --force --sign - "$work/Codex Queue.app" 2>/dev/null

stop
mkdir -p "$HOME/Applications" "$HOME/Library/LaunchAgents"
rm -rf "$app"
mv "$work/Codex Queue.app" "$app"
cat > "$login" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$id</string>
  <key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-g</string><string>$app</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
XML
open -g "$app"
echo "Installed: $app"
