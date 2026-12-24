#!/bin/bash
# Starts PostgreSQL. A wrong address must stop the first start before it makes a data directory: the image
# runs roles.sh only while that directory is new.
set -euo pipefail
source /etc/devboard/addresses.sh

owner_address
owner_database="$database"
runtime_address
[ "$database" = "$owner_database" ] || fail "DATABASE_URL and DATABASE_MIGRATION_URL must name the same database"

# The superuser is used only through the socket inside the container. Nobody knows this password.
POSTGRES_PASSWORD="$(head -c 32 /dev/urandom | base64)"
export POSTGRES_PASSWORD
exec docker-entrypoint.sh "$@"
