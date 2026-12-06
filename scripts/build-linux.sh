#!/usr/bin/env bash
# NativeAOT cannot cross-compile from Windows, so the Linux server is published from inside WSL.
# Run through `npm run build -- os:linux target:webclient [conf:debug|release]`.
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v dotnet >/dev/null; then
  echo "error: the .NET 10 SDK is not installed in this WSL distro." >&2
  exit 1
fi
if ! command -v clang >/dev/null; then
  echo "error: clang is missing (NativeAOT needs it). Install: sudo apt install clang zlib1g-dev" >&2
  exit 1
fi

config="${1:-Release}"
tier="$(echo "$config" | tr '[:upper:]' '[:lower:]')"
out="dist/${tier}/server/linux-x64"

# Resolve version from WEBMERA_VERSION env, optional $2 arg, or root package.json.
version="${WEBMERA_VERSION:-${2:-}}"
if [ -z "$version" ] && [ -f package.json ]; then
  version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)"
fi

# Override ArtifactsPath so Linux obj/bin stays inside WSL cache and never collides with Windows .temp/artifacts.
version_arg=()
if [ -n "$version" ]; then
  version_arg=("-p:Version=${version}")
fi

dotnet publish src/WebClient/API/Api.csproj -c "$config" -r linux-x64 \
  -p:ArtifactsPath="$HOME/.cache/webmera-artifacts" \
  "${version_arg[@]}" \
  -o "$out"

mv -f "$out/Webmera.Api" "$out/Webmera.Api.elf"
if [ "$tier" = "release" ]; then
  rm -f "$out/Webmera.Api.dbg"
fi
echo "Linux server ($config): $out/Webmera.Api.elf"
