#!/bin/bash
# One-time setup on a Mac: puts Writer in ~/writer-for-x and keeps it up to date.
# To undo: launchctl unload ~/Library/LaunchAgents/com.writer-for-x.update.plist, then delete that file.
main() {
  set -eu
  local dir="$HOME/writer-for-x" plist="$HOME/Library/LaunchAgents/com.writer-for-x.update.plist"
  if [ -e "$dir" ] && [ ! -e "$dir/.installed" ]; then
    echo "There is already something at $dir. Rename it, then run this again."; exit 1
  fi
  mkdir -p "$dir" "$HOME/Library/LaunchAgents"
  curl -fsS "https://raw.githubusercontent.com/gabezia/x-write-only/${WRITER_BRANCH:-main}/update.sh" -o "$dir/update.sh"
  bash "$dir/update.sh"
  cat > "$plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.writer-for-x.update</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$dir/update.sh</string></array>
  <key>StartInterval</key><integer>60</integer>
</dict></plist>
P
  launchctl unload "$plist" 2>/dev/null || true
  launchctl load "$plist"
  echo "Done. In Chrome, open chrome://extensions, click Load unpacked and choose: $dir"
  open "$dir" || true
}
main "$@"; exit
