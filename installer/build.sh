#!/usr/bin/env bash
# Builds dist/FreebuffForT3Setup.exe: the bridge as one embedded zip, run by the
# bridge's own installer. Uses the .NET Framework compiler that ships with Windows.
set -euo pipefail
cd "$(dirname "$0")/.."

CSC="${CSC:-/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe}"
mkdir -p build dist

rm -f build/payload.zip
PAYLOAD_ARGS="-Path bin,src,scripts,patches,freebuff-logo.png,package.json,README.md,asar"
if [ -f build/client.tar.gz ]; then
  cp build/client.tar.gz client.tar.gz
  PAYLOAD_ARGS="-Path bin,src,scripts,patches,freebuff-logo.png,package.json,README.md,asar,client.tar.gz"
fi
powershell.exe -NoProfile -Command \
  "Compress-Archive $PAYLOAD_ARGS -DestinationPath build/payload.zip -Force"
rm -f client.tar.gz

# Optional: bundle the patched T3 web client so the installer can patch the
# installed T3 Code app.asar and show the Freebuff logo. Only bundled when a
# patched build exists next to this repo.
if [ -d "../t3code/apps/web/dist" ]; then
  rm -f build/client.tar.gz
  tar -czf build/client.tar.gz -C ../t3code/apps/web dist
  echo "bundled patched T3 client build"
else
  rm -f build/client.tar.gz
  echo "no patched T3 client build found; skipping client bundle"
fi

RESOURCES=("/resource:build/payload.zip,payload.zip" "/resource:freebuff-logo.png,logo.png")

MSYS2_ARG_CONV_EXCL='*' "$CSC" /nologo /target:winexe \
  /out:dist/FreebuffForT3Setup.exe \
  "${RESOURCES[@]}" \
  'installer\Setup.cs' \
  /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll \
  /r:System.Windows.Forms.dll /r:System.Drawing.dll

rm -f dist/t3code-freebuff.patch dist/freebuff-logo.png
echo "built dist/FreebuffForT3Setup.exe"
echo "patch + logo (+ optional client bundle) are embedded inside the exe"