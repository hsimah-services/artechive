# artechive-sync: pulls voyagr, validates it and publishes it for nginx.
FROM docker.io/library/alpine:3.25.0
RUN apk add --no-cache git openssh-client jq coreutils \
 && mkdir -p /srv/voyagr /opt/artechive/scripts \
 && chown 1003:1003 /srv/voyagr
COPY scripts/validate.sh scripts/catalog.sh /opt/artechive/scripts/
COPY sync/sync.sh /opt/artechive/sync.sh
USER 1003:1003
VOLUME /srv/voyagr
ENTRYPOINT ["/bin/sh", "/opt/artechive/sync.sh"]
