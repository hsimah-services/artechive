# Deploying artechive on space-needle

Everything Docker lives in this repo. The-loft owns the Caddy route. Until `loft-ctl` can run services defined in other repos, deploy by hand.

On space-needle:

```
/srv/artechive/          this repo at a release tag, owned by your admin account
  deploy/.env            secrets and settings, mode 600, read by compose
/opt/artechive/          what the service writes and reads, owned by littledog:pack-member (1003:1003)
  db/                    submission history (SQLite)
  ssh/voyagr_deploy      read-only deploy key for voyagr
  ssh/known_hosts        kennl's host key
```

The checkout is only read when compose builds the images. The containers run as 1003:1003 (littledog:pack-member) and mount only the volume and the paths under `/opt/artechive`. voyagr isn't checked out on the host: artechive-sync clones it into its own volume.

## First time

1. Check out a release tag:

   ```bash
   git clone --branch v0.1.2 ssh://git@kennl.loft.hsimah.com:2222/hsimah-services/artechive.git /srv/artechive
   ```

2. Create a deploy key so artechive-sync can read voyagr, and record kennl's host key:

   ```bash
   sudo install -d -m 755 -o littledog -g pack-member /opt/artechive
   sudo install -d -m 700 -o littledog -g pack-member /opt/artechive/ssh
   sudo -u littledog ssh-keygen -t ed25519 -N '' -C artechive-sync -f /opt/artechive/ssh/voyagr_deploy
   ssh-keyscan -p 2222 kennl.loft.hsimah.com | sudo -u littledog tee /opt/artechive/ssh/known_hosts
   sudo cat /opt/artechive/ssh/voyagr_deploy.pub
   ```

   Add the public key in Forgejo: voyagr → Settings → Deploy keys, **read-only**.

3. Create the intake bot and its database folder:

   - In Forgejo, create a bot user. On the loft it's called `diggr`, and any name works. Add it to voyagr as a collaborator with **Administrator** access, because it has to read other users' permissions.
   - Log in as the bot and create a token under Settings → Applications. Leave repository access at **All**, set `repository` to **Read and write**, and leave everything else at No access. Don't choose **Specific repositories**: a token limited that way doesn't carry the bot's admin access, and Forgejo then refuses to tell intake what permission a submitter has ("Only admins can query all permissions…"). Every submission fails with that. The bot is a collaborator only on voyagr, so it can't reach other repos anyway.
   - `sudo install -d -m 700 -o littledog -g pack-member /opt/artechive/db`

4. `.env`: `install -m 600 /srv/artechive/deploy/.env.example /srv/artechive/deploy/.env`, then fill in `FORGEJO_BOT_TOKEN`, `BOT_NAME` and `BOT_EMAIL` (the bot's Forgejo login and email, so its commits link to it) and `REVIEW_API_KEY` (helarctos's `LLAMA_SWAP_API_KEY`). The other defaults match the paths above. `VOYAGR_REPO` must stay a full `ssh://` URL, because the sync container doesn't have your `~/.ssh/config`.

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
   	handle /mcp {
   		reverse_proxy artechive-intake:3000
   	}
   	handle /mcp/ {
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

`https://artefacts.loft.hsimah.com/agents/` (and `/llms.txt`) has the setup for every harness, and serves the skill at `/skills/artefact-intake/SKILL.md` and the CLI at `/skills/artechive`, both baked into the image from this repo. The skill that tells agents how to use it is in this repo at `.llms/skills/artefact-intake/`. Claude Code finds it inside this repo through a pointer in `.claude/skills/`. To use it from any repo, link it into your own skills:

```bash
ln -s ~/Projects/artechive/.llms/skills/artefact-intake ~/.claude/skills/artefact-intake
```

Agents without MCP, such as pi, and people can use `scripts/artechive` (curl and jq), with `ARTECHIVE_TOKEN` set to the same token: `artechive preview DIR`, `submit DIR`, `status ID`, `list`, `get SLUG [DIR]`, `delete SLUG REASON`, `rules`. It wraps the REST mirror. `GET /api/rules` is public: it needs no token, so an agent can read the rules before anyone has set one up, and it serves the same text as `docs/artefact-rules.md`. Every other route takes the same `Authorization: Bearer` header as MCP and answers 401 without it: `POST /api/previews`, `POST /api/submissions`, `GET /api/submissions/<id>`, `GET /api/artefacts[?query=&kind=]`, `GET /api/artefacts/<slug>`, `DELETE /api/artefacts/<slug>` with `{"reason": "..."}`.

## Updating the service

```bash
cd /srv/artechive && git fetch --tags && git checkout v0.2.1
sudo docker compose -f deploy/compose.yaml up -d --build
```

Roll back by checking out the previous tag and running the same command.

## Source links

To give every artefact's library button menu a **Source** link, add an `artechive.json` at the root of voyagr, next to `retired.json`:

```json
{ "repo_uri": "https://kennl.loft.hsimah.com/hsimah-services/voyagr" }
```

`repo_uri` is the repo's web page, without a branch or a username. artechive-sync adds the branch it publishes and `artefacts/`, in GitHub's URL style for github.com and Forgejo's for any other host, and puts the result in `status.json` as `source_url`. A bad value is logged and leaves the link out; it never holds back a publish. The file is read when sync publishes a new commit. It has nothing to do with this repo's own `artechive.json`, which lists extensions.

## Previews

`preview_artefact` writes to the `previews` volume, which artechive-intake mounts read-write at `/previews` and nginx mounts read-only at `/srv/preview`, serving it at `/preview/<token>/`. Caddy needs no change: `/preview/` falls through to nginx with the rest of the site. Intake removes previews after `PREVIEW_TTL_MINUTES` (default 60) and allows at most `MAX_PREVIEWS` (default 50) at once. The volume is disposable: `docker volume rm artechive_previews` while the stack is down clears it.

## Artefacts

No action is needed: artechive-sync publishes voyagr's `main` within `SYNC_INTERVAL` seconds (default 300). `https://artefacts.loft.hsimah.com/status.json` shows the live commit. If the logs show `failed validation`, the commit named there is held back and the previous one stays live. Fix voyagr and the next commit is picked up.
