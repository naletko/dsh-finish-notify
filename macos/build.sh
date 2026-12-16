#!/bin/bash
# Build "DSH Finish Notify.app" next to this script (macOS only, needs Xcode CLT).
# Builds for this Mac's architecture. Run this script again on a Mac with a
# different CPU architecture (the committed app is built on Apple Silicon).
set -euo pipefail
cd "$(dirname "$0")"

APP="DSH Finish Notify.app"
BIN="$APP/Contents/MacOS/dsh-finish-notify"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

swiftc -O -target "$(uname -m)-apple-macos11.0" -o "$BIN" FinishNotify.swift
chmod 755 "$BIN"

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.dsh.finish-notify</string>
<key>CFBundleName</key><string>DSH Finish Notify</string>
<key>CFBundleDisplayName</key><string>DSH Finish Notify</string>
<key>CFBundleExecutable</key><string>dsh-finish-notify</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>11.0</string>
</dict></plist>
EOF

xattr -cr "$APP" 2>/dev/null || true
codesign --force --deep --sign - "$APP"

# Let LaunchServices know this app bundle by its path, so a notification click
# can relaunch it and deliver the click callback.
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$LSREGISTER" ]; then
  "$LSREGISTER" -f "$APP" >/dev/null 2>&1 || true
fi

echo "built: $(pwd)/$APP"
