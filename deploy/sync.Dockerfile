# artechive-sync: pulls voyagr, validates it and publishes it for nginx.
FROM docker.io/library/alpine:3.25.0
# ssh refuses to run for a uid with no passwd entry, so name 1003 here.
RUN apk add --no-cache git openssh-client jq coreutils \
 && addgroup -S -g 1003 artechive \
 && adduser -S -D -H -u 1003 -G artechive -h /tmp -s /sbin/nologin artechive \
 && mkdir -p /srv/voyagr /opt/artechive/scripts \
 && chown 1003:1003 /srv/voyagr
COPY scripts/validate.sh scripts/catalog.sh /opt/artechive/scripts/
COPY sync/sync.sh /opt/artechive/sync.sh
USER 1003:1003
VOLUME /srv/voyagr
ENTRYPOINT ["/bin/sh", "/opt/artechive/sync.sh"]
