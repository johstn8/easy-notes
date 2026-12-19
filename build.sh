#!/bin/bash
# Baut build/EasyNotes.app. Mit --install wird sie nach /Applications kopiert.
set -euo pipefail
cd "$(dirname "$0")"
V=$(cat VERSION)
A=build/EasyNotes.app
rm -rf "$A"
mkdir -p "$A/Contents/MacOS" "$A/Contents/Resources"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macosx15.0" main.swift -o "$A/Contents/MacOS/EasyNotes"
cp -R web "$A/Contents/Resources/web"
cp assets/icon.icns "$A/Contents/Resources/icon.icns"
cat > "$A/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>EasyNotes</string>
<key>CFBundleIdentifier</key><string>de.johstn8.easynotes</string>
<key>CFBundleExecutable</key><string>EasyNotes</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$V</string>
<key>CFBundleVersion</key><string>$V</string>
<key>CFBundleDevelopmentRegion</key><string>de</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
P
codesign --force --sign - "$A"
echo "Fertig: $A ($V)"
if [ "${1:-}" = "--install" ]; then
  rm -rf /Applications/EasyNotes.app
  cp -R "$A" /Applications/
  echo "Installiert: /Applications/EasyNotes.app"
fi
