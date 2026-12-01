#!/bin/sh
# Point d'entrée du conteneur FitWebApp.
# Vérifie que le dossier de données est inscriptible avant de démarrer le serveur,
# pour afficher un message clair plutôt qu'une erreur SQLite obscure.
set -eu

DATA_DIR="${DATA_DIR:-/data}"

if [ ! -d "$DATA_DIR" ]; then
  mkdir -p "$DATA_DIR" 2>/dev/null || true
fi

if [ ! -d "$DATA_DIR" ] || ! ( : > "$DATA_DIR/.ecriture-test" ) 2>/dev/null; then
  echo "============================================================" >&2
  echo " ERREUR : le dossier de données « $DATA_DIR » n'est pas inscriptible." >&2
  echo "" >&2
  echo " Le conteneur tourne avec l'utilisateur uid=$(id -u) gid=$(id -g)." >&2
  echo " Sur le NAS, donnez-lui les droits sur le dossier monté, par exemple en SSH :" >&2
  echo "" >&2
  echo "   sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data" >&2
  echo "" >&2
  echo " puis redémarrez le projet dans Container Manager." >&2
  echo "============================================================" >&2
  exit 1
fi
rm -f "$DATA_DIR/.ecriture-test"

exec "$@"
