#!/bin/sh
# Cell starts this beside the app, with the path of a Unix socket, see app.json. It is the helper that runs Claude Code
# and Codex for the chat. An app that was opened from the desktop has a short PATH, so this looks for Node itself. Without one the
# chat works as before, only without the two. So it says "ready" anyway, and waits for the end.
for bin in "" /opt/homebrew/bin/ /usr/local/bin/ "$HOME/.local/bin/" "$HOME/.volta/bin/" "$HOME"/.nvm/versions/node/*/bin/ "$HOME"/.local/share/fnm/node-versions/*/installation/bin/ "$HOME/Library/Application Support/fnm/node-versions"/*/installation/bin/; do
  node="${bin}node"
  command -v "$node" >/dev/null 2>&1 && "$node" -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' 2>/dev/null || continue
  exec "$node" "$(dirname "$0")/../helper/helper.mjs" --socket "$1"
done
echo "No Node 22 or later here, so Claude Code and Codex can't answer in the chat." >&2
echo ready
exec cat >/dev/null
