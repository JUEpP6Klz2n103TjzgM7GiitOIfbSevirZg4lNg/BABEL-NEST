#!/usr/bin/env bash
# Build the unified Android extension client for Babel Nest.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export JAVA_HOME="${JAVA_HOME:-$HOME/jdk-21}"
export PATH="$JAVA_HOME/bin:$PATH"
cd "$ROOT/extension-client"
./gradlew assembleRelease --console=plain "$@"
mkdir -p "$ROOT/releases" "$ROOT/public/downloads"
APK="$ROOT/extension-client/app/build/outputs/apk/release/app-release.apk"
cp "$APK" "$ROOT/releases/babel-nest-client-2.5.0.apk"
cp "$APK" "$ROOT/public/downloads/babel-nest-client.apk"
APKSIGNER="$ANDROID_HOME/build-tools/35.0.1/apksigner"
HASH=$("$APKSIGNER" verify --print-certs "$APK" | awk -F': ' '/certificate SHA-256 digest/{print toupper($2); exit}' | sed 's/../&:/g;s/:$//')
printf 'dev.neonmark.client\n%s\n' "$HASH" > "$ROOT/releases/babel-nest-client-2.5.0-verification.txt"
cp "$ROOT/releases/babel-nest-client-2.5.0-verification.txt" "$ROOT/public/downloads/babel-nest-client-verification.txt"
sha256sum "$APK" | awk '{print $1"  babel-nest-client-2.5.0.apk"}' > "$ROOT/releases/babel-nest-client-2.5.0.apk.sha256"
cp "$ROOT/releases/babel-nest-client-2.5.0.apk.sha256" "$ROOT/public/downloads/babel-nest-client.apk.sha256"
echo "APK: $ROOT/releases/babel-nest-client-2.5.0.apk"
echo "Verification: $ROOT/releases/babel-nest-client-2.5.0-verification.txt"
