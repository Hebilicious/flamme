#!/usr/bin/env bash

set -euo pipefail

case "${1:-build}" in
  build)
    export FLAMME_CF_PREVIEW=0
    task="docs-app:build"
    ;;
  deploy) task="docs-app:deploy" ;;
  preview-build)
    export FLAMME_CF_PREVIEW=1
    task="docs-app:build"
    ;;
  preview) task="docs-app:deploy-preview" ;;
  *)
    echo "Unknown action: $1. Use build, deploy, preview-build or preview." >&2
    exit 64
    ;;
esac

export PROTO_HOME="${PROTO_HOME:-$HOME/.proto}"
export PROTO_BUILTIN_REGISTRY_NAMESPACE="${PROTO_BUILTIN_REGISTRY_NAMESPACE:-titon}"
export CARGO_HOME="${CARGO_HOME:-$HOME/.cargo}"
export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/.rustup}"
export PATH="$PROTO_HOME/shims:$PROTO_HOME/bin:$CARGO_HOME/bin:$PATH"

if ! command -v proto >/dev/null 2>&1; then
  curl --fail --location --silent --show-error https://moonrepo.dev/install/proto.sh \
    | bash -s -- 0.65.3 --no-modify-profile --no-modify-path --yes
fi

if [[ "$task" == "docs-app:build" ]] && ! command -v cargo >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 --fail --location --silent --show-error https://sh.rustup.rs \
    | sh -s -- -y --profile minimal --default-toolchain none --no-modify-path
fi

for tool in node pnpm moon; do proto install "$tool"; done
pnpm install --frozen-lockfile
moon exec --ci false --ignore-ci-checks --force --concurrency 1 "$task"
