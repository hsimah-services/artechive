# Stage 1: check the artefacts and build the gallery's catalog.
# A failing validate.sh fails the image build, so a broken artefact never ships.
FROM docker.io/library/alpine:3.22 AS catalog
RUN apk add --no-cache jq
WORKDIR /src
COPY scripts/ scripts/
COPY artefacts/ artefacts/
RUN sh scripts/validate.sh && sh scripts/catalog.sh > catalog.json

# Stage 2: plain static nginx, non-root, listening on 8080.
FROM docker.io/nginxinc/nginx-unprivileged:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
COPY assets/artichive-app-icon.svg /usr/share/nginx/html/favicon.svg
COPY artefacts/ /usr/share/nginx/html/a/
COPY --from=catalog /src/catalog.json /usr/share/nginx/html/catalog.json
EXPOSE 8080
