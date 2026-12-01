#!/bin/sh
set -eu

if [ "$#" -eq 0 ]; then
  echo "Provide a command to run inside the audit sandbox." >&2
  exit 64
fi

mkdir -p /scratch/home /scratch/tmp /scratch/cache /scratch/npm-cache /scratch/pnpm /scratch/corepack

exec /usr/bin/env -i \
  HOME=/scratch/home \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  PWD=/workspace \
  TMPDIR=/scratch/tmp \
  XDG_CACHE_HOME=/scratch/cache \
  npm_config_cache=/scratch/npm-cache \
  npm_config_offline=true \
  npm_config_audit=false \
  npm_config_fund=false \
  PNPM_HOME=/scratch/pnpm \
  COREPACK_HOME=/scratch/corepack \
  COREPACK_ENABLE_NETWORK=0 \
  CI=true \
  LANG=C.UTF-8 \
  TZ=UTC \
  "$@"
