#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_dir=$(CDPATH= cd -- "$script_dir/.." && pwd)
container_name="truefantix-event-layout-integration-$$"
database_user="truefantix_test"
database_password="truefantix_test"
database_name="primary_ticketing_test"

cleanup() {
  docker rm -f "$container_name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required for the isolated event-layout integration database." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "The Docker daemon must be available for the isolated event-layout integration database." >&2
  exit 1
fi

cd "$project_dir"

docker run --rm -d \
  --name "$container_name" \
  --label truefantix.test-lane=primary-event-layout \
  -e POSTGRES_USER="$database_user" \
  -e POSTGRES_PASSWORD="$database_password" \
  -e POSTGRES_DB="$database_name" \
  -p 127.0.0.1::5432 \
  postgres:16-alpine >/dev/null

for attempt in $(seq 1 30); do
  if docker exec "$container_name" pg_isready -U "$database_user" -d "$database_name" >/dev/null 2>&1; then
    break
  fi

  if [ "$attempt" -eq 30 ]; then
    echo "The isolated PostgreSQL container did not become ready." >&2
    docker logs "$container_name" >&2
    exit 1
  fi

  sleep 1
done

mapped_port=$(docker port "$container_name" 5432/tcp | sed 's/.*://')
database_url="postgresql://${database_user}:${database_password}@127.0.0.1:${mapped_port}/${database_name}"

echo "Applying migrations to disposable event-layout database on 127.0.0.1:${mapped_port}."
DATABASE_URL="$database_url" npx prisma migrate deploy

echo "Running the event-layout PostgreSQL integration suite."
PRIMARY_INTEGRATION_DATABASE_URL="$database_url" \
  npx jest --runInBand --detectOpenHandles src/__tests__/primary-event-layout-service.integration.test.ts src/__tests__/primary-event-seat-transfer-service.integration.test.ts
