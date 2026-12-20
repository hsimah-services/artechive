# Deploying artechive on space-needle

Everything Docker lives in this repo. The-loft only points at a release tag, holds the `.env`, and owns the Caddy route. Until `loft-ctl` can run services defined in other repos, deploy by hand.

## First time

1. Check out a release tag:

   ```bash
   sudo git clone --branch v0.1.0 ssh://git@kennl.loft.hsimah.com:2222/hsimah-services/artechive.git /srv/artechive
   ```

2. Create a deploy key so artechive-sync can read voyagr, and record kennl's host key:

   ```bash
   sudo install -d -m 700 -o 1003 -g 1003 /etc/loft/artechive
   sudo ssh-keygen -t ed25519 -N '' -C artechive-sync -f /etc/loft/artechive/voyagr_deploy
   sudo chown 1003:1003 /etc/loft/artechive/voyagr_deploy /etc/loft/artechive/voyagr_deploy.pub
   ssh-keyscan -p 2222 kennl.loft.hsimah.com | sudo tee /etc/loft/artechive/known_hosts
   ```

   Add the public key in Forgejo: voyagr → Settings → Deploy keys, **read-only**.

3. Create the intake bot and its database folder:

   - In Forgejo, create a user `artechive-bot`. Add it to voyagr as a collaborator with **Administrator** access, because it has to read other users' permissions. Create a token for it with scope `write:repository`.
   - `sudo install -d -o 1003 -g 1003 /opt/artechive/db`

4. `.env`: `sudo cp /srv/artechive/deploy/.env.example /srv/artechive/deploy/.env`, then fill in `FORGEJO_BOT_TOKEN` and `REVIEW_API_KEY` (helarctos's `LLAMA_SWAP_API_KEY`). The other defaults match the paths above.

5. Start it:

   ```bash
   sudo docker compose -f /srv/artechive/deploy/compose.yaml up -d --build
   sudo docker logs artechive-sync    # expect "published <commit> (N artefacts)"
   sudo docker logs artechive-intake  # expect "listening on :3000"
   ```

6. In the-loft, add the route to `services/mushr/Caddyfile` (LAN and Tailscale only, never the tunnel), then reload Mushr:

   ```caddyfile
   artefacts.{$LOFT_DOMAIN} {
   	import cloudflare_tls
   	handle /mcp* {
   		reverse_proxy artechive-intake:3000
   	}
   	handle /api/* {
   		reverse_proxy artechive-intake:3000
   	}
   	handle {
   		reverse_proxy artechive:8080
   	}
   }
   ```

   Health URLs: `https://artefacts.loft.hsimah.com/healthz` (site) and `artechive-intake:3000/healthz` (intake, inside the network).

## Connecting an agent

Each person makes their own Forgejo token with only the `read:user` scope (Settings → Applications). Only users with write access to voyagr can submit, and commits name them as author.

```bash
claude mcp add --transport http artechive https://artefacts.loft.hsimah.com/mcp \
  --header "Authorization: Bearer <forgejo token>"
```

The skill that tells agents how to use it is in this repo at `.llms/skills/artefact-intake/`. Claude Code finds it inside this repo through a pointer in `.claude/skills/`. To use it from any repo, link it into your own skills:

```bash
ln -s ~/Projects/artechive/.llms/skills/artefact-intake ~/.claude/skills/artefact-intake
```

Agents without MCP, such as pi, and people can use `scripts/artechive` (curl and jq), with `ARTECHIVE_TOKEN` set to the same token: `artechive submit DIR`, `status ID`, `list`, `get SLUG [DIR]`, `delete SLUG REASON`, `rules`. It wraps the REST mirror, which takes the same header: `GET /api/rules`, `POST /api/submissions`, `GET /api/submissions/<id>`, `GET /api/artefacts[?query=&kind=]`, `GET /api/artefacts/<slug>`, `DELETE /api/artefacts/<slug>` with `{"reason": "..."}`.

## Updating the service

```bash
cd /srv/artechive && sudo git fetch --tags && sudo git checkout v0.2.0
sudo docker compose -f deploy/compose.yaml up -d --build
```

Roll back by checking out the previous tag and running the same command.

## Artefacts

No action is needed: artechive-sync publishes voyagr's `main` within `SYNC_INTERVAL` seconds (default 300). `https://artefacts.loft.hsimah.com/status.json` shows the live commit. If the logs show `failed validation`, the commit named there is held back and the previous one stays live. Fix voyagr and the next commit is picked up.
