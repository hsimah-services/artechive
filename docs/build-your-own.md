# Build your own artechive

Artechive is shared as is. It runs one person's home lab and nobody supports other installs: no issues, no pull requests, no help. If you want one, this file is a prompt. Copy everything below the line into a coding agent (Claude Code, Codex or similar) running on the machine where you'll host it, and the agent will build you your own copy from this repo.

---

Help me set up my own copy of **artechive**, a self-hosted archive for the small web pages, Markdown documents and n8n workflows that AI agents make. The source is https://github.com/hsimah-services/artechive (MIT licence). It was built for one person's home lab, called "the loft", and it is unsupported: don't open issues or pull requests upstream, and don't contact the author. Everything you need is in the repo. Where this prompt and the code disagree, trust the code.

## Learn it first

Clone the repo, then read these before changing anything: `README.md`, `AGENTS.md`, `docs/deploy.md`, `docs/artefact-rules.md`, `deploy/compose.yaml`, `deploy/.env.example` and `intake/src/config.ts`.

In short, there are two repos and three containers:

- **The service repo** (upstream calls it artechive) holds the site, the checks and the containers.
- **The artefacts repo** (upstream calls it voyagr) holds `artefacts/<slug>/`, one folder per artefact, plus `retired.json` for deleted slugs.
- **artechive** (nginx) serves the gallery, the artefacts at `/a/<slug>/` and previews.
- **artechive-sync** pulls the artefacts repo every few minutes. It checks the new commit with `scripts/validate.sh` and publishes it atomically. A commit that fails the checks is never published.
- **artechive-intake** (Node 22, TypeScript) is the MCP and REST service agents submit through. It runs the rule checks, lint, and an optional review by a model. A submission that passes is committed to the artefacts repo by a bot account, with the submitter as author.

## Ask me first

Ask these in one round, with a suggested default for each. Wait for my answers.

1. **Hostname and proxy.** The hostname it will be served at, and what does TLS and reverse proxying on my side: Caddy, Traefik, nginx, or nothing, in which case publish a host port.
2. **Git host.** Intake talks to the Forgejo/Gitea API (`/api/v1`). It uses `GET /user` to identify callers, the collaborator permission endpoint to authorise them, and `POST /repos/{owner}/{repo}/contents` for commits with several files, which needs Forgejo or Gitea 1.20 or later.
   - With Forgejo or Gitea, only configuration changes.
   - With GitHub, GitLab or anything else, `intake/src/forgejo.ts` and `intake/src/auth.ts` must be rewritten for that API, and the tests with them. Tell me that and get my agreement before starting.
3. **Model review.** An OpenAI-compatible endpoint (base URL, model name, API key), or none (`REVIEW_PROVIDER=none`).
4. **Docker host.** The Docker host, the uid:gid the containers should run as, and where data should live on the host (upstream uses `/opt/artechive`).
5. **Names.** Keep the name "artechive" or rename it, and what to call the artefacts repo.
6. **Who submits.** Just me, or other people with write access to the artefacts repo.

## Then do it

1. **Make it mine.** Put the code in a new repo on my git host as my own project, not a fork that tracks upstream. Create the artefacts repo with an empty `artefacts/` (holding a `.gitkeep`) and `retired.json` containing `[]`.

2. **Replace the loft specifics.** Find them with:

   ```sh
   grep -rIn 'loft\.hsimah\|hsimah\|helarctos\|space-needle\|kennl\|diggr\|littledog\|pack-member\|loft-proxy\|1003' \
     --exclude-dir=node_modules --exclude-dir=.git .
   ```

   - **Defaults:** `intake/src/config.ts`, `deploy/compose.yaml`, `deploy/.env.example`, the `ARTECHIVE_URL` default in `scripts/artechive`, and the server instructions in `intake/src/mcp.ts`.
   - **Hosts n8n workflows may call without a warning:** `allowedHosts` in `intake/policy.json`. Adjust the test in `intake/test/lint.test.ts` that uses a loft URL.
   - **Container user:** uid/gid 1003 and the names `littledog`/`pack-member` in `deploy/*.Dockerfile` and `deploy/compose.yaml`. `deploy/sync.Dockerfile` must keep a passwd entry for the uid, because ssh refuses to run without one.
   - **Network:** the external `loft-proxy` network in `deploy/compose.yaml`. Use my proxy's network, or a host port bound to the address I choose.
   - **Text for people and agents:** `README.md`, `AGENTS.md`, `docs/deploy.md`, `docs/artefact-rules.md` (served to agents at `/api/rules`), `.llms/skills/artefact-intake/SKILL.md`, `site/llms.txt`, `site/agents/index.html`, and the comment in `site/theme.css`.
   - **CI:** `.forgejo/workflows/ci.yml` assumes upstream's runner. Adapt it to my CI, or delete it if I have none.
   - **Delete:** `docs/plan/` (upstream's design history) and this file.
   - **Keep:** `LICENSE`. MIT requires its notice. Add my own copyright line if I want.

   Change values and prose, not identifiers. Environment variables such as `VOYAGR_REPO` keep their names unless I ask for a full rename.

3. **Prove it locally** before deploying:

   ```sh
   sh scripts/validate.sh -d examples
   cd intake && npm ci && npm test && npm run build && npm run smoke && cd ..
   docker compose -f compose.dev.yaml up --build      # or: podman compose ...
   ```

   Open the local preview and check that the gallery and the example artefacts load.

4. **Deploy** following `docs/deploy.md`, adapted to my answers:
   - a bot user with Administrator access on the artefacts repo, and a token with repository read and write on **All** repositories (a token limited to specific repositories loses the admin access intake needs);
   - a read-only deploy key on the artefacts repo for the sync container, and the git host's SSH host key in `known_hosts`;
   - `deploy/.env` with mode 600;
   - `docker compose -f deploy/compose.yaml up -d --build`;
   - a proxy route that sends `/mcp`, `/mcp/` (exact matches, not `/mcp*`) and `/api/*` to the intake container on port 3000 and everything else to the web container on port 8080.

   Keep it on my LAN or VPN unless I decide otherwise and say so. Anyone who can submit can publish JavaScript that runs on this site's origin.

5. **Connect an agent and try it end to end.**
   - Make a token for me with only the `read:user` scope.
   - Add the MCP server: for Claude Code, `claude mcp add --transport http artechive https://<host>/mcp --header "Authorization: Bearer <token>"`.
   - Install the skill from `.llms/skills/artefact-intake/`.
   - Preview a small test page, submit it, and confirm it appears at `https://<host>/a/<slug>/` within the sync interval.

6. **Wrap up.** Commit to my repo. Tell me what you changed, what you skipped, and what's left for me.

## While you work

- Keep the security baseline: read-only root filesystems, `cap_drop: ALL`, `no-new-privileges`, image tags pinned exactly, and the Content-Security-Policy in `deploy/nginx.conf`. Never loosen the CSP to make an artefact work.
- Never put a token or key in a repo. They go only in `deploy/.env` or under the data folder, with tight permissions.
- Ask me before you create accounts, repos or tokens on my git host, change my reverse proxy, or start containers.
- When something doesn't fit my setup, change it in my copy. Don't report it upstream.
