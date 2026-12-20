# artechive
<p align="center">
  <img src="./assets/artichive-mark.svg" alt="Artechive Logo" style="width: 400px" />
</p>
A sandbox for locally hosted and potentially interactive artefacts from our agents.

Small, self-contained pages that agents make (a mirrored teleprompter, a quick calculator, an explainer) are kept here instead of being thrown away. Each one is a folder under `artefacts/`. A static nginx container serves them at a permanent URL, `/a/<slug>/`, with a searchable gallery at `/`. There is no backend.

## Adding an artefact

Ask an agent to add it. Claude Code picks up the `artefact-intake` skill in `.claude/skills/`, and other agents read [`AGENTS.md`](AGENTS.md). The rules are in short:

- one folder `artefacts/<slug>/` with `index.html` (or `index.md`) and an `artefact.json`
- everything self-contained with relative paths, and libraries vendored (the server blocks other hosts)
- no build step and no backend

Check before opening a PR:

```sh
sh scripts/validate.sh            # needs jq
```

## Running it

```sh
docker compose up -d --build      # http://127.0.0.1:8080
```

The image build runs `validate.sh` and generates `catalog.json`, then copies everything into `nginxinc/nginx-unprivileged`. It runs read-only and as non-root.

## Deploying on space-needle

```sh
git pull && docker compose up -d --build
```

To roll back, check out an earlier commit and run the same command.

Caddy fronts the container. If Caddy runs on the host, the default port binding (`127.0.0.1:8080`) is enough:

```caddyfile
artechive.example.lan {                # hostname to be decided
	tls internal                         # or drop this for a real ACME domain
	@outside not remote_ip private_ranges 100.64.0.0/10
	respond @outside 403                 # LAN + Tailscale only
	reverse_proxy 127.0.0.1:8080
}
```

If Caddy runs in a container, remove `ports:` from `compose.yaml`, attach the service to Caddy's network and use `reverse_proxy artechive:8080`. Set `ARTECHIVE_PORT` to change the host port.
