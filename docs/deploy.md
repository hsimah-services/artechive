# Deploying artechive

Everything Docker lives in this repo, and everything specific to one instance lives in `deploy/.env`, which git ignores. Deploy by hand. The addresses below belong to an example instance: use your own.

On the server:

```
/srv/artechive/          this repo at a release tag, owned by your admin account
  deploy/.env            secrets and settings, mode 600, read by compose
/opt/artechive/          what the service writes and reads, owned by 1003:1003
  db/                    submission history (SQLite)
  ssh/voyagr_deploy      read-only deploy key for voyagr
  ssh/known_hosts        the git host's SSH host key
```

The checkout is only read when compose builds the images. The containers run as 1003:1003 and mount only the volume and the paths under `/opt/artechive`. voyagr isn't checked out on the host: artechive-sync clones it into its own volume.

## First time

1. Check out a release tag:

   ```bash
   git clone --branch vX.Y.Z https://github.com/hsimah-services/artechive.git /srv/artechive   # the newest tag
   ```

2. Create a deploy key so artechive-sync can read voyagr, and record the git host's SSH host key. Your admin account makes the files, then hands them to 1003:

   ```bash
   sudo install -d -m 755 -o 1003 -g 1003 /opt/artechive
   sudo install -d -m 700 -o 1003 -g 1003 /opt/artechive/ssh
   sudo ssh-keygen -t ed25519 -N '' -C artechive-sync -f /opt/artechive/ssh/voyagr_deploy
   ssh-keyscan -p 2222 git.example.com | sudo tee /opt/artechive/ssh/known_hosts
   sudo chown -R 1003:1003 /opt/artechive/ssh
   sudo cat /opt/artechive/ssh/voyagr_deploy.pub
   ```

   Add the public key in Forgejo: voyagr → Settings → Deploy keys, **read-only**.

3. Create the intake bot and its database folder:

   - In Forgejo, create a bot user. Any name works. Add it to voyagr as a collaborator with **Administrator** access, because it has to read other users' permissions.
   - Log in as the bot and create a token under Settings → Applications. Leave repository access at **All**, set `repository` to **Read and write**, and leave everything else at No access. Don't choose **Specific repositories**: a token limited that way doesn't carry the bot's admin access, and Forgejo then refuses to tell intake what permission a submitter has ("Only admins can query all permissions…"). Every submission fails with that. The bot is a collaborator only on voyagr, so it can't reach other repos anyway.
   - `sudo install -d -m 700 -o 1003 -g 1003 /opt/artechive/db`

4. `.env`: `install -m 600 /srv/artechive/deploy/.env.example /srv/artechive/deploy/.env`, then set:

   - `PUBLIC_URL`, `FORGEJO_URL`, `VOYAGR_REPO_NAME` and `VOYAGR_REPO`: where artechive, the git host and the artefacts repo are.
   - `PROXY_NETWORK`: the Docker network your reverse proxy is on. `DNS_SERVER`: a resolver that knows the names above.
   - `FORGEJO_BOT_TOKEN`, `BOT_NAME` and `BOT_EMAIL`: the bot's token, Forgejo login and email, so its commits link to it.
   - `REVIEW_BASE_URL` and `REVIEW_API_KEY`: the model server, or `REVIEW_PROVIDER=none`.
   - `TZ`: the zone for dates.

   The paths match the ones above. `VOYAGR_REPO` must stay a full `ssh://` URL, because the sync container doesn't have your `~/.ssh/config`.

5. Start it:

   ```bash
   sudo docker compose -f /srv/artechive/deploy/compose.yaml up -d --build
   sudo docker logs artechive-sync    # expect "published <commit> (N artefacts)"
   sudo docker logs artechive-intake  # expect "listening on :3000"
   ```

6. Add a route to your reverse proxy and reload it. Keep it on your private network: anyone who can submit can publish JavaScript that runs on this origin. With Caddy:

   ```caddyfile
   artefacts.example.com {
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

   Health URLs: `https://artefacts.example.com/healthz` (site) and `artechive-intake:3000/healthz` (intake, inside the network).

## Connecting an agent

Each person makes their own Forgejo token with only the `read:user` scope (Settings → Applications). Only users with write access to voyagr can submit, and commits name them as author.

```bash
claude mcp add --transport http artechive https://artefacts.example.com/mcp \
  --header "Authorization: Bearer <forgejo token>"
```

`https://artefacts.example.com/agents/` (and `/llms.txt`) has the setup for every harness, and serves the skill at `/skills/artefact-intake/SKILL.md` and the CLI at `/skills/artechive`. Both are baked into the image from this repo, with your addresses filled in from `deploy/.env`. Install them from there. The copies in the repo (`.llms/skills/artefact-intake/` and `scripts/artechive`) name the example instance, so don't link to those from your own skills folder. To use the skill from any repo:

```bash
mkdir -p ~/.claude/skills/artefact-intake
curl -fsSL https://artefacts.example.com/skills/artefact-intake/SKILL.md -o ~/.claude/skills/artefact-intake/SKILL.md
```

Agents without MCP, such as pi, and people can use the CLI (curl and jq), with `ARTECHIVE_TOKEN` set to the same token: `artechive preview DIR`, `submit DIR`, `status ID`, `list`, `templates`, `get SLUG [DIR]`, `delete SLUG REASON`, `rules`. It wraps the REST mirror. `GET /api/rules` is public: it needs no token, so an agent can read the rules before anyone has set one up, and it serves the same text as `docs/artefact-rules.md`. Every other route takes the same `Authorization: Bearer` header as MCP and answers 401 without it: `GET /api/templates`, `POST /api/previews`, `POST /api/submissions`, `GET /api/submissions/<id>`, `GET /api/artefacts[?query=&kind=]`, `GET /api/artefacts/<slug>`, `DELETE /api/artefacts/<slug>` with `{"reason": "..."}`.

## Updating the service

```bash
cd /srv/artechive && git fetch --tags && git checkout vX.Y.Z
sudo docker compose -f deploy/compose.yaml config -q   # says which settings are missing, if any
sudo docker compose -f deploy/compose.yaml up -d --build
```

Roll back by checking out the previous tag and running the last command.

**Coming from v0.2.1 or earlier:** the instance's addresses used to be defaults in the compose file and now have to be in `deploy/.env`. Add `PUBLIC_URL`, `FORGEJO_URL`, `VOYAGR_REPO_NAME`, `PROXY_NETWORK` and `DNS_SERVER`, and check that `REVIEW_BASE_URL` and `TZ` are there. Compose stops before changing anything if one is missing. `repo_uri` is also no longer allowed in `artefact.json`: set it once for all artefacts (see [Source links](#source-links)).

**Coming from v0.3.0 or earlier:** there are no new settings. Artefacts can now use templates and link to `/theme.css`, which older releases refuse.

When a release changes what artefacts may contain, deploy it first and change voyagr straight after. The other way round, the old release holds back every publish until it is upgraded. After deploying, changes to voyagr that the new rules need go in one commit, because one failing artefact holds back the rest.

## Source links

To give every artefact's library button menu a **Source** link, add an `artechive.json` at the root of voyagr, next to `retired.json`:

```json
{ "repo_uri": "https://git.example.com/example-org/voyagr" }
```

`repo_uri` is the repo's web page, without a branch or a username. artechive-sync adds the branch it publishes and `artefacts/`, in GitHub's URL style for github.com and Forgejo's for any other host, and puts the result in `status.json` as `source_url`. A bad value is logged and leaves the link out; it never holds back a publish. The file is read when sync publishes a new commit. It has nothing to do with this repo's own `artechive.json`, which lists extensions.

## Templates and the theme

A new voyagr has no templates. To give agents the one for code snippets, submit `examples/fiddle` from this repo, with its template notes:

```bash
artechive submit examples/fiddle
```

To change a template, resubmit it. Artefacts already made from it keep their copy of its page until they are resubmitted.

To use your own colours, edit the values in `site/theme.css` and redeploy. The gallery and every artefact that links to `/theme.css` change together. Keep the variable names, because published artefacts depend on them.

## Previews

`preview_artefact` writes to the `previews` volume, which artechive-intake mounts read-write at `/previews` and nginx mounts read-only at `/srv/preview`, serving it at `/preview/<token>/`. Caddy needs no change: `/preview/` falls through to nginx with the rest of the site. Intake removes previews after `PREVIEW_TTL_MINUTES` (default 60) and allows at most `MAX_PREVIEWS` (default 50) at once. The volume is disposable: `docker volume rm artechive_previews` while the stack is down clears it.

## Artefacts

No action is needed: artechive-sync publishes voyagr's `main` within `SYNC_INTERVAL` seconds (default 300). `https://artefacts.example.com/status.json` shows the live commit. If the logs show `failed validation`, the commit named there is held back and the previous one stays live. Fix voyagr and the next commit is picked up.
