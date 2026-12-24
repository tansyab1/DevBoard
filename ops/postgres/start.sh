#!/bin/bash
# Starts PostgreSQL. A wrong address must stop the first start before it makes a data directory: the image
# runs roles.sh only while that directory is new.
set -euo pipefail
source /etc/devboard/addresses.sh

owner_address
owner_place="$host/$database"
runtime_address
[ "$host/$database" = "$owner_place" ] ||
  fail "DATABASE_URL and DATABASE_MIGRATION_URL must name the same host and the same database"

/etc/devboard/certificates.sh start
# health.sh compares its time with that of the certificate.
touch /tmp/certificate-loaded

# The superuser is used only through the socket inside the container. Nobody knows this password.
POSTGRES_PASSWORD="$(head -c 32 /dev/urandom | base64)"
export POSTGRES_PASSWORD
exec docker-entrypoint.sh "$@"
