#!/bin/bash
# Makes and renews the TLS certificates of `db` (NR-024):
#
#   certificates.sh start | running [<folder of the keys> <folder of the clients>]
#
# - authority.pem: the authority of this instance and its key, for ten years.
# - server.pem: the certificate of `db` and its key, for one year. It is replaced 30 days before its end,
#   also while `db` runs (health.sh), and when the host name in the addresses has changed.
# - ca.crt: the authority without its key. This is all that the clients get.
#
# Each key lies in one file with its certificate, which is moved into place when it is complete. So an
# interrupted run leaves the old pair or none, and never two halves that do not fit.
set -euo pipefail
umask 077
source /etc/devboard/addresses.sh

mode="$1"
keys="${2:-/var/lib/postgresql/tls}"
clients="${3:-/run/db-authority}"

HOUR=3600
DAY=86400
AUTHORITY_DAYS=3650
SERVER_DAYS=365
RENEW_DAYS=30
# The authority is replaced as "not valid yet" only if it becomes valid later than this from now. A clock
# that is behind, by seconds or by the hour of the summer time, must not cost a good authority: running
# clients keep the old one and would fail until they are restarted. Until the clock has caught up, clients
# refuse new connections with "certificate is not yet valid", for at most this time. So it is not longer.
TOLERANCE=$((2 * HOUR))

# Makes <file> with openssl's further options. The key is written to the memory of the container first.
make_pair() {
  local file="$1" days="$2"
  shift 2
  openssl req -x509 -config /dev/null -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days "$days" \
    -keyout "$work/key" -out "$work/crt" "$@" 2>"$work/error" || {
    echo "openssl could not make $file: $(head -n 1 "$work/error")" >&2
    exit 1
  }
  cat "$work/crt" "$work/key" >"$keys/$file.new"
  sync "$keys/$file.new"
  mv "$keys/$file.new" "$keys/$file"
}

make_authority() {
  # First, so that an interruption cannot leave a certificate of the old authority.
  rm -f "$keys/server.pem"
  make_pair authority.pem "$AUTHORITY_DAYS" -subj "/CN=DevBoard database authority" \
    -addext basicConstraints=critical,CA:TRUE,pathlen:0 -addext keyUsage=critical,keyCertSign
  echo "db has a new authority. Restart web and worker if they were running."
}

make_server() {
  make_pair server.pem "$SERVER_DAYS" -subj "/CN=$host" \
    -CA "$keys/authority.pem" -CAkey "$keys/authority.pem" -addext "subjectAltName=DNS:$host" \
    -addext basicConstraints=critical,CA:FALSE -addext extendedKeyUsage=serverAuth
}

# Whether the certificate in <file> is good in <seconds> from now. Further options of openssl may follow.
is_good_in() {
  local file="$1" seconds="$2"
  shift 2
  openssl verify -partial_chain -trusted "$file" -attime "$(($(date +%s) + seconds))" "$@" \
    "$file" >/dev/null 2>&1
}

# Whether the certificate names the host and is good now and for more than RENEW_DAYS. One that a clock
# ahead of time has made is not good yet. It gets no TOLERANCE, because no client needs a restart for a new
# one. The authority is not looked at, so one that is not valid yet does not cause new ones again and again.
is_server_good() {
  is_good_in "$keys/server.pem" 0 -verify_hostname "$host" &&
    is_good_in "$keys/server.pem" $((RENEW_DAYS * DAY)) -verify_hostname "$host"
}

owner_address
mkdir -p "$keys"
exec 9>"$keys/lock"
flock 9
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The clients read the authority at their start only, so a running `db` keeps it. It is replaced in its
# last year, before a certificate could outlive it, and when it becomes valid only after TOLERANCE.
if [ "$mode" = start ]; then
  { is_good_in "$keys/authority.pem" "$TOLERANCE" &&
    is_good_in "$keys/authority.pem" $((SERVER_DAYS * DAY)); } || make_authority
  openssl x509 -in "$keys/authority.pem" -out "$work/ca.crt"
  chmod 644 "$work/ca.crt"
  cp --preserve=mode "$work/ca.crt" "$clients/ca.crt.new"
  mv "$clients/ca.crt.new" "$clients/ca.crt"
fi
is_server_good || make_server
