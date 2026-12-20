# artechive: nginx serving the gallery and viewers (baked in) and the
# artefacts published by artechive-sync (volume at /srv/voyagr).
FROM docker.io/nginxinc/nginx-unprivileged:1.30.6-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
COPY assets/artichive-app-icon.svg /usr/share/nginx/html/favicon.svg
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1:8080/healthz || exit 1
