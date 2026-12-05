# syntax=docker/dockerfile:1
#
# Image unique FitWebApp : frontend (web/) + backend (server/) dans un seul conteneur.
# Construite pour linux/amd64 et linux/arm64 par la CI (docker buildx + QEMU).
#
#   docker build -t fitwebapp .
#   docker run --rm -p 3000:3000 -e APP_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
#     -e PUBLIC_URL=http://localhost:3000 -v "$PWD/data:/data" fitwebapp

ARG NODE_IMAGE=node:24-bookworm-slim

# ---------------------------------------------------------------------------
# Étape 1 : build du frontend (Vite) → /build/web/dist
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS web-build
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY shared/ /build/shared/
COPY web/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Étape 2 : build du backend (esbuild) → /build/server/dist
#           puis suppression des dépendances de développement
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS server-build
WORKDIR /build/server
COPY server/package.json server/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY shared/ /build/shared/
COPY server/ ./
RUN npm run build \
 && npm prune --omit=dev --no-audit --no-fund

# ---------------------------------------------------------------------------
# Étape 3 : image finale (exécution)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

ARG APP_VERSION=dev
ARG VCS_REF=unknown
ARG SOURCE_URL=https://github.com/burniern/FitWebApp

LABEL org.opencontainers.image.title="FitWebApp" \
      org.opencontainers.image.description="PWA de suivi fitness et nutrition auto-hébergée" \
      org.opencontainers.image.source="${SOURCE_URL}" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.licenses="UNLICENSED"

# tzdata : fuseau horaire système (rappels à l'heure de Zurich) ;
# ca-certificates : appels HTTPS (Anthropic, Open Food Facts, GitHub).
# upgrade : correctifs de sécurité Debian publiés après l'image de base (scan Trivy bloquant).
# Durcissement (phase 16) : npm, npx, corepack et yarn sont retirés de l'image d'exécution (seul « node » est
# utilisé : serveur et dist/cli.js) : moins d'outils exploitables dans le conteneur et moins de dépendances
# analysées par Trivy (la taille de l'image ne change pas, ces fichiers restent dans les couches de base).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends tzdata ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    DATA_DIR=/data \
    PORT=3000 \
    TZ=Europe/Zurich \
    WEB_DIST_DIR=/app/web/dist

WORKDIR /app

# Fichiers de l'application appartenant à root (lecture seule pour l'utilisateur « node »).
COPY --from=server-build /build/server/package.json ./package.json
COPY --from=server-build /build/server/node_modules ./node_modules
COPY --from=server-build /build/server/dist ./dist
COPY --from=web-build /build/web/dist ./web/dist
COPY docker/entrypoint.sh /usr/local/bin/fitwebapp-entrypoint.sh

# Dossier de données (base SQLite, images d'exercices…) inscriptible par « node » (uid/gid 1000).
RUN chmod 0755 /usr/local/bin/fitwebapp-entrypoint.sh \
 && mkdir -p /data \
 && chown node:node /data

USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# Arrêt propre : SIGTERM → fin des requêtes en cours, point de contrôle WAL, fermeture de la base (20 s au plus,
# server/src/services/lifecycle.ts). Le conteneur doit laisser au moins 30 s (stop_grace_period du compose).
STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/local/bin/fitwebapp-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/index.js"]
