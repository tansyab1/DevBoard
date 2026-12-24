#!/bin/bash
# The health check of `db`. It also keeps the certificate valid, because nothing else runs regularly here.
# If a renewal fails, `db` is shown as unhealthy but goes on, and 30 days are left to repair it.
set -euo pipefail

# Over TCP, because the server that runs during the first set-up listens on its socket only.
pg_isready --quiet --host=127.0.0.1

/etc/devboard/certificates.sh running
if [ /var/lib/postgresql/tls/server.pem -nt /tmp/certificate-loaded ]; then
  # New connections get the new certificate. Open ones stay.
  pg_ctl reload --silent
  touch /tmp/certificate-loaded
fi
