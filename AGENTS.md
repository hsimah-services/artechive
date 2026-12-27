# Artechive: rules for agents working on this repo

Artechive is a self-hosted service for the small pages and documents that agents make. The artefacts themselves live in a separate repo, called **voyagr** here. This repo holds everything needed to run the service: the site, the checks, the containers.

- **Making or submitting an artefact?** Read [docs/artefact-rules.md](docs/artefact-rules.md) and use the `artefact-intake` skill ([.llms/skills/artefact-intake/SKILL.md](.llms/skills/artefact-intake/SKILL.md)). Don't add artefacts to this repo: `examples/` only holds a couple for local testing.
- **Changing the service?** Read on.

This repo is public. Nothing in it names a real host, address or account: those come from `deploy/.env`. Use the example instance everywhere, exactly as written: `https://artefacts.example.com`, `https://git.example.com` and `example-org/voyagr`. `scripts/fill-instance.sh` replaces them in what the web image serves, and intake does the same for the rules.

## Layout

```
site/                 gallery (/), Markdown viewer (/md/), agents page (/agents/, /llms.txt),
                      library button (bar.js), theme.css, icons, removed page, style, fonts
scripts/validate.sh   artefact rule checks: sh scripts/validate.sh -d DIR [-r retired.json] [slug ...]
scripts/catalog.sh    builds catalog.json for the gallery: sh scripts/catalog.sh DIR
scripts/install-extensions.sh  checks the extensions in artechive.json and copies them into the web root
scripts/fill-instance.sh  puts the instance's addresses into the pages, skill and CLI the web image serves
scripts/artechive     CLI over the intake REST API (submit, status, list, templates, get, delete, rules)
.llms/skills/         the artefact-intake skill agents follow to submit
.claude/skills/       pointer so Claude Code finds that skill; keep its description in step
sync/sync.sh          artechive-sync: pulls voyagr, validates, publishes atomically
intake/               artechive-intake (TypeScript, Node 22): MCP + REST, lint, model review, commits
intake/policy.json    lint rule levels: error | warn | off
deploy/               production compose, Dockerfiles, nginx config, .env.example
compose.dev.yaml      local preview serving examples/
examples/             sample artefacts for local runs and CI
artechive.json        which extensions to install, and where (empty list in git)
extensions/           built extension folders to install; contents are gitignored
test/                 artefact rule, installer, fill-instance and sync tests, and the hello extension fixture (not in examples/, where every folder is an artefact)
docs/                 artefact rules (served to agents), extensions and deployment notes
```

## How it runs

Three containers, defined in `deploy/compose.yaml` and configured by `deploy/.env`:

- **artechive**: nginx with `site/` baked in, plus the intake skill and CLI at `/skills/` for `/agents/`. It serves `/a/<slug>/` and `catalog.json` from the volume that artechive-sync publishes, and `/preview/<token>/` from the volume intake writes previews to. A retired slug answers 410 with `site/gone.html`. A folder with `index.md` redirects to `/md/`. `sub_filter` adds `site/bar.js` (the library button) after `<head>` on artefact HTML.
- **artechive-sync**: every 5 minutes it fetches voyagr's `main`. A new commit is checked with `validate.sh`, gets a `catalog.json`, and is swapped in by renaming a symlink. A commit that fails validation is never published, and the last good one stays live. It also refuses to replace live artefacts with an empty tree unless `ALLOW_EMPTY=1`.
- **artechive-intake**: the MCP (`/mcp`) and REST (`/api/*`) service agents submit through. `preview_artefact` runs validate.sh and lint only and writes the result to the previews volume for an hour, without committing. Each submission runs validate.sh, then lint (`intake/src/lint.ts`, levels from `policy.json`), then the model review (`intake/src/review.ts`, an OpenAI-compatible endpoint, such as llama-swap), one at a time. A pass is committed to voyagr by the bot with the submitter as author, and the commit message records every check's result.

Templates are artefacts whose `artefact.json` has a `template` object naming the files to fill in. An artefact made from one (`from_template`) is submitted with only those files. Intake copies the rest from voyagr's `main` before the checks run, so each artefact stays complete on its own, and tells the reviewer which files it copied instead of showing them. `examples/fiddle` is the template for code snippets. Its preview is a sandboxed document of its own, so `app.js` links `/theme.css` into it and holds dark mode back unless the snippet imports the theme itself.

Extensions are prebuilt static folders baked into the artechive image. While the image builds, `scripts/install-extensions.sh` checks the extensions listed in `artechive.json`, copies each to its own path, such as `/agua/`, and writes `/extensions.json`, which the gallery reads to link to them. See [docs/extensions.md](docs/extensions.md).

Deploying the service is manual: check out a release tag on the server and `docker compose -f deploy/compose.yaml up -d --build`. Artefacts deploy themselves through artechive-sync. See [docs/deploy.md](docs/deploy.md).

## Conventions

- Containers follow one baseline: uid 1003, read-only root, `cap_drop: ALL`, no-new-privileges, tmpfs `/tmp`, rotated logs, no host ports (the reverse proxy reaches them over its own Docker network). Pin images to exact tags.
- Shell scripts are POSIX `sh` with jq, since they run in Alpine containers. Use `set -o pipefail` wherever a pipe's failure matters.
- The CI runner has no Docker. Check configs inside pinned images as job containers, never by building images in CI.
- Artefacts link to `/theme.css`, so `site/theme.css` is a contract: change colours if you need to, but never rename or remove a variable, and add new ones to the list in `docs/artefact-rules.md`.

## Adding a lint rule

Lint is where quality rules go. Each rule has a level in `intake/policy.json`: `error` (rejects, can't be forced), `warn` (blocks unless forced) or `off`.

- **HTML rules from html-validate** need no code. Turn one on or off under `htmlValidate.rules` ([rule list](https://html-validate.org/rules/)). Every html-validate finding reports at the `html-valid` level.
- **New rules** go in `intake/src/lint.ts`: call `r.add('rule-name', file, line, message)` from the right place (the JS AST visitor, the HTML, CSS or Markdown pass), give it a level in `policy.json`, and add a case to `intake/test/lint.test.ts`. Write the message so an agent can act on it: what's wrong and what to do instead.
- Check the examples still lint clean (`npm test` does), and list the rule in `docs/artefact-rules.md` so agents know about it before they submit.

## Commands

```sh
sh scripts/validate.sh -d examples                 # check the example artefacts
sh test/validate.test.sh                           # test the rules for paths and templates
sh test/install-extensions.test.sh                 # test the extension installer
sh test/fill-instance.test.sh                      # test filling in the instance's addresses
sh test/sync-source-url.test.sh                    # test the source link sync publishes
docker compose -f compose.dev.yaml up --build      # preview on http://127.0.0.1:8080
cd intake && npm ci && npm test                    # intake tests (need jq; fake Forgejo and model)
npm run build && npm run smoke                     # check the bundled server
REVIEW_BASE_URL=... REVIEW_API_KEY=... node tools/try-review.ts ../examples/fiddle   # lint + real model review, no commit
node test/cli.harness.ts 3998                      # intake + fake Forgejo on :3998, for trying scripts/artechive
```

Node's type stripping runs the TypeScript directly, so use only erasable syntax: no enums, no constructor parameter properties.

With rootless podman, use `podman compose -f compose.dev.yaml up --build`.
