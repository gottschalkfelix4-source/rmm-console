#!/bin/bash
# Startet PostgreSQL, MeshCentral und die RMM-Konsole in einem Container.
# Beim ersten Start werden Schlüssel, Passwörter, Datenbank und das MeshCentral-Service-Konto angelegt.
set -euo pipefail

log() { echo "[rmm-aio] $*"; }

DATA=/data
PGDATA="$DATA/postgres"
MESH_DIR="$DATA/meshcentral"
MESH_CONFIG="$MESH_DIR/data/config.json"
SECRETS="$DATA/secrets.env"
MESH_CLI=(node /opt/meshcentral/meshcentral/meshcentral --configfile "$MESH_CONFIG")

: "${SERVER_NAME:?SERVER_NAME fehlt: IP-Adresse oder Domain, unter der Server und Agenten MeshCentral erreichen (z. B. 192.168.1.10)}"
: "${ADMIN_EMAIL:?ADMIN_EMAIL fehlt}"
: "${ADMIN_PASSWORD:?ADMIN_PASSWORD fehlt (mindestens 8 Zeichen)}"
WEB_PORT="${WEB_PORT:-4100}"
MESH_PORT="${MESH_PORT:-4430}"
MESH_USER=rmm-service

if [[ "$SERVER_NAME" != *.* ]]; then
  log "WARNUNG: SERVER_NAME '$SERVER_NAME' enthält keinen Punkt. MeshCentral arbeitet dann nur im lokalen Netzsegment."
fi

mkdir -p "$PGDATA" "$MESH_DIR/data" "$MESH_DIR/files" "$MESH_DIR/backups"

# ---- Geheimnisse (einmalig erzeugt, bleiben im Volume) ----------------------------
if [[ ! -f "$SECRETS" ]]; then
  log "Erzeuge Schlüssel und Passwörter"
  umask 077
  {
    echo "PG_PASSWORD=$(openssl rand -hex 24)"
    echo "MESH_PASSWORD=$(openssl rand -hex 24)"
    echo "MESH_LOGIN_KEY=$(openssl rand -hex 80)"
    echo "JWT_SECRET=$(openssl rand -hex 32)"
  } > "$SECRETS"
  umask 022
fi
# shellcheck disable=SC1090
source "$SECRETS"

# ---- PostgreSQL ------------------------------------------------------------------
chown -R postgres:postgres "$PGDATA"
chmod 700 "$PGDATA"
mkdir -p /run/postgresql && chown postgres:postgres /run/postgresql
if [[ ! -s "$PGDATA/PG_VERSION" ]]; then
  log "Initialisiere PostgreSQL"
  pwfile=$(mktemp) && echo "$PG_PASSWORD" > "$pwfile" && chown postgres "$pwfile"
  su-exec postgres initdb -D "$PGDATA" -U postgres --pwfile="$pwfile" --auth=scram-sha-256 --encoding=UTF8 >/dev/null
  rm -f "$pwfile"
  NEW_DB=1
fi
su-exec postgres pg_ctl -D "$PGDATA" -o "-c listen_addresses=127.0.0.1 -p 5432" -l "$PGDATA/server.log" -w start >/dev/null
if [[ "${NEW_DB:-}" == 1 ]]; then
  PGPASSWORD="$PG_PASSWORD" psql -h 127.0.0.1 -U postgres -q -c "CREATE ROLE rmm LOGIN PASSWORD '$PG_PASSWORD'" -c "CREATE DATABASE rmm OWNER rmm"
fi
log "PostgreSQL läuft"

# ---- MeshCentral-Konfiguration ------------------------------------------------------
if [[ ! -f "$MESH_CONFIG" ]]; then
  log "Lege MeshCentral-Konfiguration an"
  cat > "$MESH_CONFIG" <<EOF
{
  "\$schema": "https://raw.githubusercontent.com/Ylianst/MeshCentral/master/meshcentral-config-schema.json",
  "settings": {
    "cert": "",
    "port": 0,
    "aliasPort": 0,
    "redirPort": 0,
    "mpsPort": 0,
    "WANonly": true,
    "SelfUpdate": false,
    "AllowFraming": true,
    "WebRTC": true,
    "AgentPong": 300,
    "plugins": { "enabled": false },
    "LoginCookieEncryptionKey": ""
  },
  "domains": {
    "": { "title": "RMM Engine", "NewAccounts": false, "minify": true, "localSessionRecording": false }
  }
}
EOF
fi
# Servername, Port und gemeinsamen Schlüssel bei jedem Start aus den Einstellungen übernehmen
tmp=$(mktemp)
jq --arg cert "$SERVER_NAME" --argjson port "$MESH_PORT" --arg key "$MESH_LOGIN_KEY" \
  '.settings.cert = $cert | .settings.port = $port | .settings.aliasPort = $port | .settings.LoginCookieEncryptionKey = $key | .settings.trustedProxy = ["127.0.0.1"]' \
  "$MESH_CONFIG" > "$tmp" && mv "$tmp" "$MESH_CONFIG"

# Öffentliche Adresse (z. B. https://rmm.example.com hinter einem Reverse-Proxy): Agenten und Installer verbinden
# sich darüber; die Konsole leitet MeshCentral weiter. MeshCentral braucht dafür das Zertifikat des Proxys (certUrl).
PUBLIC_URL="${PUBLIC_URL:-}"
PUBLIC_URL="${PUBLIC_URL%/}"
tmp=$(mktemp)
if [[ -n "$PUBLIC_URL" ]]; then
  if [[ ! "$PUBLIC_URL" =~ ^https://([^/:]+)(:([0-9]+))?$ ]]; then
    log "FEHLER: PUBLIC_URL muss die Form https://name[:port] haben (ohne Pfad), ist aber '$PUBLIC_URL'"
    exit 1
  fi
  PUBLIC_HOST="${BASH_REMATCH[1]}"
  PUBLIC_PORT="${BASH_REMATCH[3]:-443}"
  jq --arg host "$PUBLIC_HOST" --argjson port "$PUBLIC_PORT" --arg url "$PUBLIC_URL/" \
    '.settings.agentAliasDNS = $host | .settings.agentAliasPort = $port | .domains[""].certUrl = $url' \
    "$MESH_CONFIG" > "$tmp" && mv "$tmp" "$MESH_CONFIG"
  log "Öffentliche Adresse: $PUBLIC_URL (Agenten verbinden sich über wss://$PUBLIC_HOST:$PUBLIC_PORT/agent.ashx)"
else
  jq 'del(.settings.agentAliasDNS, .settings.agentAliasPort, .domains[""].certUrl)' "$MESH_CONFIG" > "$tmp" && mv "$tmp" "$MESH_CONFIG"
fi

# Service-Konto für die Konsole (MeshCentral darf dabei noch nicht laufen). Die Markierung liegt neben der
# MeshCentral-Datenbank: Fehlt die Datenbank, wird das Konto neu angelegt.
if [[ ! -f "$MESH_DIR/data/.rmm-service-account" || ! -f "$MESH_DIR/data/meshcentral.db" ]]; then
  log "Lege MeshCentral-Service-Konto an"
  "${MESH_CLI[@]}" --createaccount "$MESH_USER" --pass "$MESH_PASSWORD" --email "$MESH_USER@rmm.local" || true
  "${MESH_CLI[@]}" --resetaccount "$MESH_USER" --pass "$MESH_PASSWORD"
  "${MESH_CLI[@]}" --adminaccount "$MESH_USER"
  touch "$MESH_DIR/data/.rmm-service-account"
fi
rm -f "$MESH_DIR/.service-account" # Markierung früherer Versionen

# ---- Dienste starten ------------------------------------------------------------------
pids=()
shutdown() {
  log "Beende Dienste"
  for p in "${pids[@]}"; do kill -TERM "$p" 2>/dev/null || true; done
  wait "${pids[@]}" 2>/dev/null || true
  su-exec postgres pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null || true
  exit "${1:-0}"
}
trap 'shutdown 0' TERM INT

(cd /opt/meshcentral && exec "${MESH_CLI[@]}") &
pids+=($!)
log "MeshCentral startet auf Port $MESH_PORT (https://$SERVER_NAME:$MESH_PORT)"

(
  cd /opt/rmm
  export API_HOST=0.0.0.0 API_PORT="$WEB_PORT" \
    DATABASE_URL="postgres://rmm:$PG_PASSWORD@127.0.0.1:5432/rmm" \
    MESH_URL="https://127.0.0.1:$MESH_PORT" MESH_TLS_INSECURE=true \
    MESH_PUBLIC_URL="${MESH_PUBLIC_URL:-${PUBLIC_URL:-https://$SERVER_NAME:$MESH_PORT}}" \
    WEB_ORIGIN="${WEB_ORIGIN:-${PUBLIC_URL:-http://$SERVER_NAME:$WEB_PORT}}" \
    MESH_USER MESH_PASSWORD MESH_LOGIN_KEY JWT_SECRET ADMIN_EMAIL ADMIN_PASSWORD
  exec su-exec rmm node apps/server/dist/index.js
) &
pids+=($!)
log "Konsole startet auf Port $WEB_PORT"

# Endet ein Dienst, wird der Container beendet (Neustart über die Restart-Policy)
set +e
wait -n "${pids[@]}"
log "Ein Dienst wurde beendet, Container stoppt"
shutdown 1
