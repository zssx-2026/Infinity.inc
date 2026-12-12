#!/bin/sh
set -eu

cd "$(dirname "$0")"
export PORT="${PORT:-8000}"
exec node server.mjs
