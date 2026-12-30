#!/bin/bash
# Runs once, for a new data directory: makes the owner role, its database and the runtime role.
# The owner is no superuser. `migrate` gives the runtime role its rights (db/migrations/0001_roles).
set -euo pipefail
source /etc/devboard/addresses.sh

# \password sends only a hash, so the password can get into no log and no list of statements. psql reads it
# from the terminal if there is one, and otherwise from its input.
set_password() {
  printf '%s\n%s\n' "$password" "$password" |
    setsid --wait psql -v ON_ERROR_STOP=1 --username postgres --quiet -c "\\password $role" >/dev/null 2>&1 ||
    fail "the password of the role $role could not be set"
}

owner_address
psql -v ON_ERROR_STOP=1 --username postgres --quiet <<SQL
CREATE ROLE $role LOGIN;
CREATE DATABASE $database OWNER $role;
SQL
set_password

runtime_address
psql -v ON_ERROR_STOP=1 --username postgres --quiet -c "CREATE ROLE $role LOGIN"
set_password
