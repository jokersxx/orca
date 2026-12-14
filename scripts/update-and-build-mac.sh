#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> Fetching upstream stablyai/orca..."
git fetch upstream main

echo "==> Rebasing custom branch onto upstream/main..."
git rebase upstream/main

echo "==> Installing dependencies..."
corepack pnpm install --frozen-lockfile
corepack pnpm -C mobile install --frozen-lockfile

echo "==> Building desktop assets and native addons..."
corepack pnpm run build:desktop
corepack pnpm run build:native
corepack pnpm run ensure:electron-runtime

echo "==> Packaging local macOS app (dist/mac-arm64/Orca.app)..."
COMMIT="$(git rev-parse --short=12 HEAD)"
VERSION="$(node -p "require('./package.json').version")-local.$(date +%s).${COMMIT}"
ORCA_BUILD_COMMIT="$COMMIT" ORCA_LOCAL_BUILD_VERSION="$VERSION" CSC_IDENTITY_AUTO_DISCOVERY=false \
  corepack pnpm exec electron-builder --config config/electron-builder.config.cjs --mac --dir

echo ""
echo "Done! Your custom Orca app is ready at:"
echo "  $(pwd)/dist/mac-arm64/Orca.app"
echo ""
echo "To install into /Applications (quit Orca first):"
echo "  rm -rf '/Applications/Orca Custom.app' && cp -R dist/mac-arm64/Orca.app '/Applications/Orca Custom.app'"
