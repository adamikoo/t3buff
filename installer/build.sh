#!/usr/bin/env bash
# Builds dist/FreebuffForT3Setup.exe: the bridge as one embedded zip, run by the
# bridge's own installer. Uses the .NET Framework compiler that ships with Windows.
set -euo pipefail
cd "$(dirname "$0")/.."

CSC="${CSC:-/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe}"
mkdir -p build dist

rm -f build/payload.zip
powershell.exe -NoProfile -Command \
  'Compress-Archive -Path bin,src,scripts,patches,freebuff-logo.png,package.json,README.md -DestinationPath build/payload.zip -Force'

MSYS2_ARG_CONV_EXCL='*' "$CSC" /nologo /target:winexe \
  /out:dist/FreebuffForT3Setup.exe \
  "/resource:build/payload.zip,payload.zip" \
  "/resource:freebuff-logo.png,logo.png" \
  'installer\Setup.cs' \
  /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll \
  /r:System.Windows.Forms.dll /r:System.Drawing.dll

rm -f dist/t3code-freebuff.patch dist/freebuff-logo.png
echo "built dist/FreebuffForT3Setup.exe"
echo "patch + logo are embedded inside the exe (no extra files needed)"
