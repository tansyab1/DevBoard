# Reads the two database addresses for start.sh and roles.sh. Names variables and never prints a value.

fail() {
  echo "Wrong configuration of db: $1" >&2
  exit 1
}

# Gives the value of a variable, or the content of the file that <name>_FILE names.
read_secret() {
  local file="$1_FILE"
  if [ -n "${!file:-}" ]; then
    [ -z "${!1:-}" ] || fail "$1 and $file are both set; set only one of them"
    [ -r "${!file}" ] || fail "$file names a file that the user $(id -un) ($(id -u)) cannot read"
    cat "${!file}"
  else
    printf '%s' "${!1:-}"
  fi
}

# Sets role, password, host and database from the address in the variable $1.
read_address() {
  local address
  address="$(read_secret "$1")"
  [ -n "$address" ] || fail "$1 is missing"
  [[ "$address" =~ ^postgres(ql)?://([a-z_][a-z0-9_]*):([^:@/?#[:space:]]+)@([A-Za-z0-9.-]+)(:[0-9]+)?/([a-z_][a-z0-9_]*)(\?[^#]*)?$ ]] ||
    fail "$1 must be postgres://<role>:<password>@db:5432/<database>, with role and database in small letters, digits and _"
  role="${BASH_REMATCH[2]}"
  password="${BASH_REMATCH[3]//\\/\\\\}"
  host="${BASH_REMATCH[4],,}"
  database="${BASH_REMATCH[6]}"
  printf -v password '%b' "${password//%/\\x}"
}

owner_address() {
  read_address DATABASE_MIGRATION_URL
}

# The first migration gives the rights to this role by its name.
runtime_address() {
  read_address DATABASE_URL
  [ "$role" = devboard_app ] || fail "DATABASE_URL must use the role devboard_app"
}
