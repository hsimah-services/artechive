# artechive: nginx serving the gallery, viewers and extensions (baked in) and the
# artefacts published by artechive-sync (volume at /srv/voyagr).
# Installs the extensions listed in artechive.json (see docs/extensions.md).
FROM docker.io/library/alpine:3.25.0 AS extensions
RUN apk add --no-cache jq
WORKDIR /build
COPY scripts/install-extensions.sh scripts/
COPY site/ site/
COPY artechive.json ./
COPY extensions/ extensions/
RUN sh scripts/install-extensions.sh -c artechive.json -s site -o /installed

FROM docker.io/nginxinc/nginx-unprivileged:1.30.6-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
COPY --from=extensions /installed/ /usr/share/nginx/html/
# site/favicon.ico and site/apple-touch-icon.png are rendered from the same SVG:
#   magick -background none -density 600 assets/artichive-app-icon.svg -resize 256x256 /tmp/i.png
#   magick /tmp/i.png -define icon:auto-resize=48,32,16 site/favicon.ico
#   magick /tmp/i.png -resize 180x180 -background '#1f3b2a' -flatten -depth 8 -strip site/apple-touch-icon.png
COPY assets/artichive-app-icon.svg /usr/share/nginx/html/favicon.svg
# What /agents/ offers harnesses to install: the intake skill and the CLI.
COPY .llms/skills/artefact-intake/SKILL.md /usr/share/nginx/html/skills/artefact-intake/SKILL.md
COPY scripts/artechive /usr/share/nginx/html/skills/artechive
# Mount point for artechive-intake's previews volume (see compose.yaml).
USER root
RUN install -d -o 1003 -g 1003 /srv/preview
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1:8080/healthz || exit 1
