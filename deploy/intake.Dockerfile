# artechive-intake: MCP and REST service that checks submissions and commits
# them to voyagr. Bundled with esbuild, so the runtime image has no node_modules.
FROM docker.io/library/node:22.23.5-alpine3.25 AS build
WORKDIR /src
COPY intake/package.json intake/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY intake/ ./
RUN npm run build

FROM docker.io/library/node:22.23.5-alpine3.25
# validate.sh needs jq and GNU coreutils, as in artechive-sync.
RUN apk add --no-cache jq coreutils \
 && mkdir -p /data /previews /opt/artechive/intake \
 && chown 1003:1003 /data /previews
COPY --from=build /src/dist/server.mjs /opt/artechive/intake/server.mjs
COPY scripts/validate.sh /opt/artechive/scripts/
COPY docs/artefact-rules.md /opt/artechive/docs/
COPY intake/policy.json /opt/artechive/policy.json
ENV NODE_ENV=production NODE_NO_WARNINGS=1
USER 1003:1003
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "/opt/artechive/intake/server.mjs"]
