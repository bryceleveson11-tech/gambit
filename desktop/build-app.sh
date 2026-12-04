#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DESKTOP_DIR="$ROOT/desktop"
BUILD_DIR="$DESKTOP_DIR/build"
APP="${1:-$HOME/Desktop/Gambit.app}"

# The installed Command Line Tools can ship a newer SDK than swiftc expects.
# Prefer the newest compatible 26.x SDK, then fall back to the active SDK.
SDK=""
if [ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk" ]; then
  SDK="/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk"
elif [ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX26.sdk" ]; then
  SDK="/Library/Developer/CommandLineTools/SDKs/MacOSX26.sdk"
elif [ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX15.4.sdk" ]; then
  SDK="/Library/Developer/CommandLineTools/SDKs/MacOSX15.4.sdk"
else
  SDK="$(xcrun --show-sdk-path)"
fi

mkdir -p "$BUILD_DIR"
echo "Compiling Gambit against $SDK"
swiftc -O -swift-version 5 -parse-as-library \
  -sdk "$SDK" \
  -framework Cocoa -framework WebKit \
  "$DESKTOP_DIR/GambitApp.swift" \
  -o "$BUILD_DIR/Gambit"

echo "Building $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BUILD_DIR/Gambit" "$APP/Contents/MacOS/Gambit"
cp "$DESKTOP_DIR/Info.plist" "$APP/Contents/Info.plist"
cp "$DESKTOP_DIR/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
chmod +x "$APP/Contents/MacOS/Gambit"

# Ad-hoc signing is enough for a locally built personal app.
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

echo "Built $APP"
