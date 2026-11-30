# RMM Console All-in-One: Konsole, MeshCentral und PostgreSQL in einem Container.
# Basis ist das offizielle MeshCentral-Image (Alpine, Node.js, MeshCentral samt Modulen).
# Bauen aus dem Projektverzeichnis:  docker build -f docker/aio/Dockerfile -t rmm-console-aio .

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY apps/server apps/server
COPY apps/web apps/web
RUN npm run build -w apps/server && npm run build -w apps/web

# MeshCentral samt vorinstallierten Modulen aus dem offiziellen Image übernehmen. Nicht direkt darauf
# aufbauen: Es deklariert /opt/meshcentral/meshcentral-* als VOLUME, Docker legt dort anonyme Volumes an,
# und die Daten gingen bei jedem Update des Containers verloren.
FROM ghcr.io/ylianst/meshcentral:latest AS meshcentral

# Gleiche Node-Hauptversion und Alpine wie das MeshCentral-Image (native Module)
FROM node:24-alpine
RUN apk add --no-cache bash jq postgresql18 postgresql18-client su-exec tini tzdata openssl \
 && adduser -D -H -s /sbin/nologin rmm
COPY --from=meshcentral /opt/meshcentral/meshcentral /opt/meshcentral/meshcentral

# Konsole: nur Laufzeit-Abhängigkeiten des Backends
WORKDIR /opt/rmm
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev -w apps/server --include-workspace-root=false && npm cache clean --force
COPY --from=build /app/apps/server/dist apps/server/dist
COPY apps/server/drizzle apps/server/drizzle
COPY --from=build /app/apps/web/dist apps/web/dist

# Alle veränderlichen Daten liegen unter /data (ein Volume)
RUN for d in data files backups; do ln -s /data/meshcentral/$d /opt/meshcentral/meshcentral-$d; done
COPY docker/aio/start.sh /usr/local/bin/rmm-aio
RUN sed -i 's/\r$//' /usr/local/bin/rmm-aio && chmod 755 /usr/local/bin/rmm-aio

ENV NODE_ENV=production \
    WEB_PORT=4100 \
    MESH_PORT=4430
VOLUME /data
EXPOSE 4100 4430
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s CMD wget -q -O /dev/null "http://127.0.0.1:${WEB_PORT}/login" || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/rmm-aio"]
