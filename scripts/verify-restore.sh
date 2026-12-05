#!/bin/sh
# =============================================================================
# FitWebApp — vérification de bout en bout des sauvegardes hors site (développement)
#
# Rejoue localement, SANS aucun service externe, la chaîne complète de production :
#   docker-compose.yml (profil litestream) + litestream.yml + scripts/restore.sh
# avec un faux stockage S3 local (rclone serve s3) à la place de Cloudflare R2.
#
#   sh scripts/verify-restore.sh                 construit l'image puis vérifie
#   FITWEBAPP_IMAGE=fitwebapp:local sh scripts/verify-restore.sh   image existante
#
# Étapes vérifiées :
#   1. démarrage de l'application + Litestream, écritures réelles (CLI) et concurrentes ;
#   2. restore.sh --check (sans interruption) : la réplique contient les dernières écritures ;
#   3. restauration à un instant passé (--timestamp) ;
#   4. arrêt propre (SIGTERM : code 0, base fermée) ;
#   5. sinistre (base supprimée) puis restore.sh --apply : application saine, données identiques ;
#   6. la réplication reprend après la restauration ;
#   7. restauration depuis une copie locale (--from-file).
#
# NE PAS lancer sur le NAS de production (noms de conteneurs identiques) : machine de développement uniquement.
# Prérequis : Docker avec Compose v2, accès aux images litestream/litestream et rclone/rclone.
# =============================================================================
set -eu
# pipefail quand le shell le connaît (bash et ash de Synology, dash récent) ; sinon ignoré (POSIX sh).
(set -o pipefail) 2>/dev/null && set -o pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
RCLONE_IMAGE="rclone/rclone:1.76.0"
WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/fitwebapp-verify-restore.XXXXXX")"
IMAGE="${FITWEBAPP_IMAGE:-}"
DC="docker compose"
FAILED=0

log() { echo "[verif] $*"; }
fail() { echo "[verif] ÉCHEC : $*" >&2; FAILED=1; exit 1; }

cleanup() {
  code=$?
  if [ -f "$WORKDIR/docker-compose.yml" ]; then
    if [ "$code" -ne 0 ]; then
      (cd "$WORKDIR" && $DC --profile litestream logs --tail 40 2>/dev/null) || true
    fi
    (cd "$WORKDIR" && $DC --profile litestream down -v --remove-orphans >/dev/null 2>&1) || true
  fi
  rm -rf "$WORKDIR"
  if [ "$code" -eq 0 ] && [ "$FAILED" -eq 0 ]; then log "TOUT EST VERT"; fi
}
trap cleanup EXIT INT TERM

for c in fitwebapp fitwebapp-litestream fitwebapp-cloudflared fitwebapp-watchtower; do
  if docker inspect "$c" >/dev/null 2>&1; then
    fail "un conteneur « $c » existe déjà : ce script ne doit pas tourner à côté d'une installation réelle."
  fi
done

if [ -z "$IMAGE" ]; then
  IMAGE="fitwebapp:verify-restore"
  log "Construction de l'image $IMAGE …"
  docker build -q -t "$IMAGE" "$REPO" >/dev/null
fi

# --- Projet temporaire : fichiers de production + surcharge de test --------------
cp "$REPO/docker-compose.yml" "$REPO/litestream.yml" "$WORKDIR/"
mkdir -p "$WORKDIR/scripts" "$WORKDIR/data" "$WORKDIR/s3/sauvegardes" "$WORKDIR/watchtower"
cp "$REPO/scripts/restore.sh" "$WORKDIR/scripts/"
chown -R 1000:1000 "$WORKDIR/data" 2>/dev/null || chmod 777 "$WORKDIR/data"
chmod 777 "$WORKDIR/s3" "$WORKDIR/s3/sauvegardes"
: > "$WORKDIR/tunnel.env"

KEY="$(head -c 32 /dev/urandom | base64)"
cat > "$WORKDIR/.env" <<EOF
COMPOSE_PROJECT_NAME=fitwebapp-verif
COMPOSE_FILE=docker-compose.yml:docker-compose.verif.yml
COMPOSE_PROFILES=litestream
APP_ENCRYPTION_KEY=$KEY
PUBLIC_URL=http://localhost:3000
EXERCISE_IMAGES_URL=http://127.0.0.1:9/
LOG_LEVEL=info
EOF
cat > "$WORKDIR/litestream.env" <<'EOF'
LITESTREAM_ENDPOINT=http://s3:9000
LITESTREAM_REGION=us-east-1
LITESTREAM_BUCKET=sauvegardes
LITESTREAM_PATH=fitwebapp
LITESTREAM_ACCESS_KEY_ID=verif-cle
LITESTREAM_SECRET_ACCESS_KEY=verif-secret-local-uniquement
LITESTREAM_SSE_C_KEY=
LITESTREAM_RETENTION=720h
LITESTREAM_HEARTBEAT_URL=
EOF
cat > "$WORKDIR/docker-compose.verif.yml" <<EOF
# Surcharge de test : image locale, contrôle de santé accéléré, faux S3, services externes désactivés.
services:
  fitwebapp:
    image: $IMAGE
    healthcheck:
      interval: 2s
      start_period: 60s
  litestream:
    depends_on:
      s3:
        condition: service_started
  s3:
    image: $RCLONE_IMAGE
    command: ["serve", "s3", "--addr", ":9000", "--auth-key", "verif-cle,verif-secret-local-uniquement", "/s3"]
    volumes:
      - ./s3:/s3
    networks:
      - fitwebapp_net
  cloudflared:
    profiles: ["jamais"]
  watchtower:
    profiles: ["jamais"]
EOF

cd "$WORKDIR"
$DC config -q || fail "docker compose config"

wait_healthy() {
  i=0
  while [ $i -lt 90 ]; do
    s="$(docker inspect -f '{{.State.Health.Status}}' fitwebapp 2>/dev/null || echo absent)"
    [ "$s" = "healthy" ] && return 0
    i=$((i + 1)); sleep 1
  done
  fail "l'application n'est pas devenue « healthy » (état : $s)"
}

app_exec() { $DC exec -T fitwebapp "$@"; }

# Nombre de lignes par table de la base en service (lecture seule).
rows_live() { app_exec node --disable-warning=ExperimentalWarning dist/cli.js check-db --rows /data/fitwebapp.db | grep '^rows ' | sort; }

# Restaure la réplique dans data/restauration-test (restore.sh --check --keep) et renvoie ses lignes.
rows_replica() {
  sh scripts/restore.sh --check --keep "$@" >"$WORKDIR/restore.log" 2>&1 || { cat "$WORKDIR/restore.log" >&2; return 1; }
  $DC run --rm --no-deps -T --entrypoint node fitwebapp --disable-warning=ExperimentalWarning dist/cli.js check-db --rows /data/restauration-test/fitwebapp.db | grep '^rows ' | sort
}

# Nombre de lignes de la table meta dans une sortie de rows_live / rows_replica.
marker_count() { echo "$1" | awk '$2 == "meta" { print $3 }'; }

# Nombre de marqueurs « verif:* » (écrits par ce script) dans la base en service.
markers_live() {
  app_exec node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync('/data/fitwebapp.db', { readOnly: true });
    console.log(db.prepare(\"SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'verif:%'\").get().n);
  " | tr -d '\r'
}

# Écritures concurrentes (seconde connexion, comme un autre processus) : 200 marqueurs dans meta.
write_markers() {
  app_exec node --disable-warning=ExperimentalWarning -e "
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync('/data/fitwebapp.db');
    db.exec('PRAGMA busy_timeout = 5000');
    const ins = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    for (let i = 0; i < 200; i++) ins.run('verif:$1:' + i, 'x'.repeat(500));
    db.close();
  "
}

# --- 1. Démarrage et écritures ------------------------------------------------
log "1. Démarrage (application + Litestream + faux S3) …"
$DC up -d >/dev/null 2>&1 || { $DC up -d; fail "docker compose up"; }
wait_healthy
app_exec node dist/cli.js invite --role user >/dev/null
write_markers lot1
sleep 2
T1="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
sleep 2
write_markers lot2
app_exec node dist/cli.js invite --role admin >/dev/null
LIVE="$(rows_live)"
[ "$(marker_count "$LIVE")" -ge 400 ] || fail "marqueurs absents de la base en service"
log "   base en service : $(echo "$LIVE" | wc -l) tables, $(marker_count "$LIVE") lignes dans meta"

# --- 2. La réplique rattrape la base en service (sync-interval 10 s) -----------
log "2. restore.sh --check : attente de la réplication …"
i=0
REPLICA=""
while [ $i -lt 12 ]; do
  sleep 5
  REPLICA="$(rows_replica || true)"
  [ "$REPLICA" = "$LIVE" ] && break
  i=$((i + 1))
done
[ "$REPLICA" = "$LIVE" ] || { echo "--- en service"; echo "$LIVE"; echo "--- réplique"; echo "$REPLICA"; fail "la réplique ne correspond pas à la base en service"; }
log "   réplique identique à la base en service (toutes les tables)"

# --- 3. Restauration à un instant passé ----------------------------------------
log "3. restore.sh --check --timestamp $T1 …"
PAST="$(rows_replica --timestamp "$T1")" || fail "restauration à un instant passé"
PAST_MARKERS="$(marker_count "$PAST")"
LIVE_MARKERS="$(marker_count "$LIVE")"
[ "$PAST_MARKERS" -lt "$LIVE_MARKERS" ] || fail "--timestamp n'a pas restauré un état antérieur ($PAST_MARKERS / $LIVE_MARKERS)"
log "   état au $T1 : $PAST_MARKERS lignes dans meta (contre $LIVE_MARKERS maintenant)"

# --- 4. Arrêt propre ------------------------------------------------------------
log "4. Arrêt propre de l'application (SIGTERM) …"
$DC stop fitwebapp >/dev/null 2>&1
CODE="$(docker inspect -f '{{.State.ExitCode}}' fitwebapp)"
[ "$CODE" = "0" ] || fail "code de sortie $CODE après SIGTERM"
$DC logs fitwebapp 2>/dev/null | grep "arrêt terminé" >/dev/null || fail "message d'arrêt propre absent du journal"
log "   code 0, « Base fermée, arrêt terminé » journalisé"

# --- 5. Sinistre puis restauration réelle ---------------------------------------
log "5. Sinistre : arrêt du projet, suppression de la base, restore.sh --apply …"
$DC down >/dev/null 2>&1
rm -rf data/fitwebapp.db data/fitwebapp.db-wal data/fitwebapp.db-shm data/.fitwebapp.db-litestream
# Le faux S3 représente le stockage externe (Cloudflare R2), toujours disponible.
$DC up -d s3 >/dev/null 2>&1
sh scripts/restore.sh --apply --yes >"$WORKDIR/apply.log" 2>&1 || { cat "$WORKDIR/apply.log"; fail "restore.sh --apply"; }
wait_healthy
AFTER="$(rows_live)"
[ "$(markers_live)" = "400" ] || fail "marqueurs perdus après restauration ($(markers_live) / 400)"
# Tables non modifiées par un redémarrage (une invitation d'amorçage est recréée à chaque démarrage sans admin).
for t in users schema_migrations foods exercises programs; do
  a="$(echo "$LIVE" | awk -v t="$t" '$2 == t { print $3 }')"
  b="$(echo "$AFTER" | awk -v t="$t" '$2 == t { print $3 }')"
  [ "$a" = "$b" ] || fail "table $t : $a ligne(s) avant, $b après"
done
READY="$(app_exec node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>r.json()).then(j=>console.log(JSON.stringify(j)))")"
echo "$READY" | grep -q '"database":"ok"' || fail "readiness après restauration : $READY"
log "   application saine, données identiques ; readiness : $READY"

# --- 6. La réplication reprend après restauration --------------------------------
log "6. Écritures après restauration, la réplication doit reprendre …"
write_markers lot3
LIVE2="$(rows_live)"
i=0
while [ $i -lt 12 ]; do
  sleep 5
  REPLICA="$(rows_replica || true)"
  [ "$(marker_count "$REPLICA")" = "$(marker_count "$LIVE2")" ] && break
  i=$((i + 1))
done
[ "$(marker_count "$REPLICA")" = "$(marker_count "$LIVE2")" ] || fail "la réplication n'a pas repris après la restauration ($(marker_count "$REPLICA") / $(marker_count "$LIVE2"))"
log "   réplique à jour ($(marker_count "$REPLICA") lignes dans meta)"

# --- 7. Restauration depuis une copie locale ---------------------------------------
log "7. Copie manuelle puis restore.sh --apply --from-file …"
COPY="$(app_exec node --disable-warning=ExperimentalWarning dist/cli.js backup | sed -n 's#^Copie créée et vérifiée : /data/##p' | tr -d '\r')"
[ -n "$COPY" ] || fail "copie manuelle non créée"
write_markers lot4
sh scripts/restore.sh --apply --yes --from-file "data/$COPY" >"$WORKDIR/apply2.log" 2>&1 || { cat "$WORKDIR/apply2.log"; fail "restore.sh --from-file"; }
wait_healthy
M="$(markers_live)"
[ "$M" = "600" ] || fail "--from-file : $M marqueurs au lieu de 600 (le lot écrit après la copie doit avoir disparu)"
log "   base revenue à l'état de la copie ($M marqueurs, le lot suivant a disparu)"

# --- 8. Après une restauration depuis une copie plus ancienne, la réplication repart de cette base -----
log "8. Écritures après --from-file : la réplique doit suivre la base restaurée …"
write_markers lot5
LIVE3="$(markers_live)"
i=0
R=""
while [ $i -lt 12 ]; do
  sleep 5
  if rows_replica >/dev/null 2>&1; then
    R="$($DC run --rm --no-deps -T --entrypoint node fitwebapp --disable-warning=ExperimentalWarning -e "
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync('/data/restauration-test/fitwebapp.db', { readOnly: true });
      console.log(db.prepare(\"SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'verif:%'\").get().n);
      console.log(db.prepare(\"SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'verif:lot4:%'\").get().n);
    " 2>/dev/null | tr -d '\r' | paste -sd' ')"
    [ "$R" = "$LIVE3 0" ] && break
  fi
  i=$((i + 1))
done
[ "$R" = "$LIVE3 0" ] || fail "après --from-file, la réplique ne suit pas la base restaurée (réplique : « $R », attendu : « $LIVE3 0 »)"
log "   réplique = base restaurée + nouvelles écritures ($LIVE3 marqueurs, aucun du lot abandonné)"

# --- 9. La supervision voit la réplication active -------------------------------------
log "9. /api/health/ready voit Litestream actif …"
sleep 11 # cache de 10 s de la route
READY="$(app_exec node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>r.json()).then(j=>console.log(JSON.stringify(j)))")"
echo "$READY" | grep -q '"replication":"ok"' || fail "readiness : réplication non détectée : $READY"
log "   $READY"
