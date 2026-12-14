#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

echo "Running isolated reserved-seating rehearsal: snapshot materialization, immutable inventory, and exact/best-available hold conflicts."
exec "$script_dir/run-event-layout-integration.sh"
