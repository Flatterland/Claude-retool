#!/usr/bin/env bash
# EasyColor Studio - Adobe Premiere Pro Plugin Installer for macOS & Linux

echo "======================================================="
echo "EasyColor Studio - Adobe Premiere Pro Plugin Installer"
echo "======================================================="

# Enable PlayerDebugMode in macOS preferences
if [[ "$OSTYPE" == "darwin"* ]]; then
  echo "1. Enabling Adobe CEP Extension Debug Mode..."
  for ver in 10 11 12 13 14 15 16; do
    defaults write com.adobe.CSXS.$ver PlayerDebugMode 1 2>/dev/null || true
  done
fi

TARGET_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions/com.flatterland.easycolor"
mkdir -p "$HOME/Library/Application Support/Adobe/CEP/extensions"

echo "2. Copying extension files to $TARGET_DIR..."
cp -R "$(dirname "$0")/com.flatterland.easycolor" "$TARGET_DIR"

echo "======================================================="
echo "[SUCCESS] EasyColor Premiere Pro Plugin Installed!"
echo "Open Adobe Premiere Pro -> Window > Extensions > EasyColor Studio"
echo "======================================================="
