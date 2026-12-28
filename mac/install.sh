#!/bin/sh
# Makes "Codex Queue.app" in ~/Applications. Run it again to repair the app.
set -e
[ "$(uname)" = Darwin ] || { echo 'Codex Queue is for macOS only.'; exit 1; }
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
app="${1:-$HOME/Applications}/Codex Queue.app"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Codex keeps a copy of this repository up to date; the app prefers it and falls back to its own.
cat > "$work/main.js" <<'JS'
function run() {
  const own = `${ObjC.unwrap($.NSBundle.mainBundle.resourcePath)}/mac`;
  const latest = `${ObjC.unwrap($.NSHomeDirectory())}/.codex/.tmp/marketplaces/codex-auto-resume/mac`;
  const read = (folder) => {
    const text = $.NSString.stringWithContentsOfFileEncodingError(`${folder}/window.js`, $.NSUTF8StringEncoding, null);
    return ObjC.unwrap(text);
  };
  const folder = read(latest) ? latest : own;
  (0, eval)(`${read(folder)}\n;codexQueue`)(folder);
}
JS
osacompile -l JavaScript -o "$work/Codex Queue.app" "$work/main.js"
mkdir "$work/Codex Queue.app/Contents/Resources/mac"
cp "$here/window.js" "$here/queue.sh" "$here/queue.mjs" "$work/Codex Queue.app/Contents/Resources/mac/"
plutil -replace CFBundleIdentifier -string io.github.nashwu0117.codex-queue "$work/Codex Queue.app/Contents/Info.plist"
codesign --force --sign - "$work/Codex Queue.app" 2>/dev/null
mkdir -p "$(dirname "$app")"
rm -rf "$app"
mv "$work/Codex Queue.app" "$app"
echo "Installed: $app"
