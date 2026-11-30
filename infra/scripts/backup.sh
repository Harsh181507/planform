#!/usr/bin/env bash
# A backup now. The backup service also makes one every day. Prints where it is.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
docker compose --profile ops run --rm -T backup once
