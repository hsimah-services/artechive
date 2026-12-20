# Artechive: rules for agents

Artechive keeps the small, self-contained web pages that agents make (tools, toys, explainers, notes) so they aren't thrown away. Each one is a folder in this repo. A static nginx container on space-needle serves them at a permanent URL. There is **no backend**: the server only hands out files.

To add an artefact, follow the intake procedure in [`.claude/skills/artefact-intake/SKILL.md`](.claude/skills/artefact-intake/SKILL.md). Claude Code loads it as the `artefact-intake` skill, and any other agent can read it as plain instructions.

## The artefact rules

`scripts/validate.sh` enforces these. The Docker build fails if it fails.

1. **One folder, one slug.** `artefacts/<slug>/`, where the slug is lowercase kebab-case (`mirror-teleprompter`). The slug is the URL (`/a/<slug>/`), so it is **never renamed or reused** once merged.
2. **One entry file.** `index.html` for a page, or `index.md` for a document, never both. A Markdown artefact opens in the shared viewer at `/md/`.
3. **Self-contained and relative.** Everything the page needs sits inside its folder and is referenced by relative path (`./app.js`, `img/a.png`). Don't use root-absolute paths (`/x.js`). The one exception is `href="/"`, which links back to the gallery. There is no build step: no npm, no bundler, no `package.json`.
4. **No outside network.** Never load scripts, styles, fonts or images from another host (CDNs, Google Fonts) and never `fetch` another host. Download any library into `vendor/` inside the folder, pinned to an exact version, keeping its licence file next to it. Use system fonts, or vendor a font file. The server sends a Content-Security-Policy that blocks other hosts anyway, so a CDN link simply won't work. Ordinary `<a href="https://...">` links are fine.
5. **No backend.** The page must work as static files. It can keep a single viewer's state in `localStorage` (wrapped in try/catch), but it can't depend on server state.
6. **Small and clean.** Keep a folder under about 1 MB. Larger is allowed with a reason given in the PR. Don't include secrets, API keys or personal data about real people. No symlinks.
7. **`artefact.json` describes it.** These keys are allowed, and no others:

   | key | required | value |
   |---|---|---|
   | `title` | yes | Short human name, sentence case |
   | `description` | yes | One or two sentences: what it does and when you'd use it |
   | `created` | yes | `YYYY-MM-DD`, the day it was added |
   | `tags` | no | Array of lowercase kebab-case strings, e.g. `["video", "tool"]` |
   | `made_with` | no | Which agent or model made it, e.g. `"Claude"` |
   | `prompt` | no | The original ask, in a sentence or two, without personal details |

A good artefact also works on a phone (around 400px wide), works in both light and dark mode, and starts with useful sample content rather than a blank screen.

## Layout

```
artefacts/<slug>/      the artefacts (served at /a/<slug>/)
site/                  gallery (/), markdown viewer (/md/), shared style and fonts
scripts/validate.sh    rule checks: sh scripts/validate.sh [slug ...]
scripts/catalog.sh     builds catalog.json for the gallery (run by the Docker build)
Dockerfile, nginx.conf, compose.yaml   the static host
```

Never edit `catalog.json` by hand. It is generated from each `artefact.json` at build time and isn't committed.

## Commands

```sh
sh scripts/validate.sh                      # check every artefact
sh scripts/validate.sh my-slug              # check one artefact
docker compose up -d --build                # build and serve on 127.0.0.1:8080
```

## Workflow

Add each artefact on its own branch (`artefact/<slug>`) and open a PR. CI runs `validate.sh`. After merge, space-needle deploys with `git pull && docker compose up -d --build`.
