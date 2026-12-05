#!/bin/sh
# =============================================================================
# FitWebApp — restauration de la base SQLite (docs/SAUVEGARDES.md)
#
# À lancer en SSH sur le NAS (ou le serveur), dans le dossier du projet (celui qui
# contient docker-compose.yml), avec les droits Docker (sudo sur Synology) :
#
#   sudo sh scripts/restore.sh --check
#       Test SANS interruption : restaure la réplique Litestream dans
#       data/restauration-test/, vérifie son intégrité, puis la supprime.
#       À faire une fois par mois (une sauvegarde jamais restaurée n'est pas une sauvegarde).
#
#   sudo sh scripts/restore.sh --apply
#       Restauration réelle : restaure la réplique, la vérifie, arrête l'application,
#       met l'ancienne base de côté (data/avant-restauration-<date>/), installe la base
#       restaurée et redémarre. Demande confirmation (sauf --yes).
#
# Options :
#   --timestamp 2026-12-01T18:30:00Z   état de la base à cet instant (UTC, format RFC 3339)
#   --from-file data/backups/fitwebapp-2026-12-01.db
#                                      utiliser une copie locale quotidienne au lieu de Litestream
#   --yes                              ne pas demander de confirmation (--apply)
#   --keep                             (--check) conserver data/restauration-test/
#   --project-dir CHEMIN               dossier du projet (défaut : dossier courant, sinon parent du script)
#
# Codes de sortie : 0 succès, 1 échec, 2 utilisation incorrecte.
# =============================================================================
set -eu
# pipefail quand le shell le connaît (bash et ash de Synology, dash récent) ; sinon ignoré (POSIX sh).
(set -o pipefail) 2>/dev/null && set -o pipefail

MODE=""
TIMESTAMP=""
FROM_FILE=""
ASSUME_YES=0
KEEP=0
PROJECT_DIR="${PROJECT_DIR:-}"

usage() {
  sed -n '2,29p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

die() {
  echo "ERREUR : $*" >&2
  exit 1
}

info() {
  echo "==> $*"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE="check" ;;
    --apply) MODE="apply" ;;
    --timestamp) [ $# -ge 2 ] || usage; TIMESTAMP="$2"; shift ;;
    --from-file) [ $# -ge 2 ] || usage; FROM_FILE="$2"; shift ;;
    --yes) ASSUME_YES=1 ;;
    --keep) KEEP=1 ;;
    --project-dir) [ $# -ge 2 ] || usage; PROJECT_DIR="$2"; shift ;;
    -h|--help) usage ;;
    *) echo "Option inconnue : $1" >&2; usage ;;
  esac
  shift
done
[ -n "$MODE" ] || usage
if [ -n "$TIMESTAMP" ] && [ -n "$FROM_FILE" ]; then
  echo "--timestamp et --from-file sont incompatibles." >&2
  exit 2
fi
if [ -n "$TIMESTAMP" ] && ! echo "$TIMESTAMP" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'; then
  echo "--timestamp : format attendu 2026-12-01T18:30:00Z" >&2
  exit 2
fi

# --- Dossier du projet et commande Compose -------------------------------------
if [ -z "$PROJECT_DIR" ]; then
  if [ -f ./docker-compose.yml ]; then
    PROJECT_DIR="$(pwd)"
  else
    PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
  fi
fi
[ -f "$PROJECT_DIR/docker-compose.yml" ] || die "docker-compose.yml introuvable dans $PROJECT_DIR (option --project-dir)."
cd "$PROJECT_DIR"

if docker compose version >/dev/null 2>&1; then
  DC="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  DC="docker-compose"
else
  die "Docker Compose introuvable (docker compose ou docker-compose)."
fi

DATA="data"
DB="$DATA/fitwebapp.db"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
if [ "$MODE" = "check" ]; then
  WORK="$DATA/restauration-test"
else
  WORK="$DATA/restauration-$STAMP"
fi
RESTORED="$WORK/fitwebapp.db"

[ -d "$DATA" ] || die "Dossier $PROJECT_DIR/$DATA introuvable."
if [ "$(id -u)" -ne 0 ]; then
  echo "Attention : le script n'est pas lancé en root (sudo) ; les droits sur data/ peuvent manquer." >&2
fi

if [ -z "$FROM_FILE" ]; then
  [ -f litestream.env ] || die "litestream.env introuvable : Litestream n'est pas configuré (voir docs/SAUVEGARDES.md), ou utilisez --from-file."
  [ -f litestream.yml ] || die "litestream.yml introuvable à côté de docker-compose.yml."
fi

rm -rf "$WORK"
mkdir -p "$WORK"
chown 1000:1000 "$WORK" 2>/dev/null || true

cleanup_check() {
  if [ "$MODE" = "check" ] && [ "$KEEP" -eq 0 ]; then rm -rf "$WORK"; fi
}

# --- 1. Récupération de la base (sans toucher à la base en service) ------------
if [ -n "$FROM_FILE" ]; then
  [ -f "$FROM_FILE" ] || die "Copie introuvable : $FROM_FILE"
  info "Copie locale utilisée : $FROM_FILE"
  cp "$FROM_FILE" "$RESTORED"
  chown 1000:1000 "$RESTORED" 2>/dev/null || true
else
  info "Restauration de la réplique Litestream dans $WORK/ …"
  set -- restore -config /etc/litestream.yml -o "/$RESTORED"
  if [ -n "$TIMESTAMP" ]; then set -- "$@" -timestamp "$TIMESTAMP"; fi
  set -- "$@" /data/fitwebapp.db
  if ! $DC --profile litestream run --rm --no-deps -T litestream "$@"; then
    cleanup_check
    die "La restauration Litestream a échoué (clés, bucket, réseau ? Voir le message ci-dessus)."
  fi
fi
[ -s "$RESTORED" ] || { cleanup_check; die "Aucune base obtenue (réplique vide ?)."; }

# --- 2. Vérification d'intégrité avec l'image de l'application ------------------
info "Vérification de la base restaurée …"
if ! $DC run --rm --no-deps -T --entrypoint node fitwebapp dist/cli.js check-db "/$RESTORED"; then
  cleanup_check
  die "La base restaurée est inutilisable : rien n'a été modifié."
fi

if [ "$MODE" = "check" ]; then
  if [ "$KEEP" -eq 1 ]; then
    info "Test réussi. Base restaurée conservée : $PROJECT_DIR/$RESTORED"
  else
    cleanup_check
    info "Test de restauration réussi (rien n'a été modifié)."
  fi
  exit 0
fi

# --- 3. Remplacement de la base en service ---------------------------------------
if [ "$ASSUME_YES" -ne 1 ]; then
  printf "L'application va être arrêtée et sa base remplacée. Continuer ? [oui/NON] "
  read -r answer
  [ "$answer" = "oui" ] || { info "Abandon : rien n'a été modifié ($RESTORED conservé)."; exit 1; }
fi

SERVICES="fitwebapp"
if $DC config --services 2>/dev/null | grep -x litestream >/dev/null; then SERVICES="litestream fitwebapp"; fi
info "Arrêt de : $SERVICES"
# shellcheck disable=SC2086
$DC stop $SERVICES

BACKUP_DIR="$DATA/avant-restauration-$STAMP"
mkdir -p "$BACKUP_DIR"
for f in "$DB" "$DB-wal" "$DB-shm" "$DATA/.fitwebapp.db-litestream"; do
  if [ -e "$f" ]; then mv "$f" "$BACKUP_DIR/"; fi
done
info "Ancienne base mise de côté dans $BACKUP_DIR/"

mv "$RESTORED" "$DB"
rm -rf "$WORK"
chown 1000:1000 "$DB" 2>/dev/null || true

info "Redémarrage …"
$DC up -d

# --- 4. Attente de l'état « sain » ------------------------------------------------
i=0
status=""
while [ $i -lt 90 ]; do
  status="$(docker inspect -f '{{.State.Health.Status}}' fitwebapp 2>/dev/null || echo absent)"
  [ "$status" = "healthy" ] && break
  i=$((i + 1))
  sleep 2
done
if [ "$status" != "healthy" ]; then
  echo "L'application n'est pas « healthy » (état : $status). Journal : $DC logs --tail 50 fitwebapp" >&2
  echo "Retour arrière : arrêter le projet, remettre les fichiers de $BACKUP_DIR/ dans $DATA/, redémarrer." >&2
  exit 1
fi
info "Restauration terminée : l'application est en service."
info "Ancienne base conservée dans $PROJECT_DIR/$BACKUP_DIR/ (à supprimer après vérification)."
