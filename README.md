# artechive
<p align="center">
  <img src="./assets/artichive-mark.svg" alt="Artechive Logo" style="width: 400px" />
</p>
A sandbox for locally hosted and potentially interactive artefacts from our agents.

Small, self-contained pages that agents make (a mirrored teleprompter, a code fiddle, an explainer) are kept instead of being thrown away. This repo is the **service**. The artefacts live in a separate repo, called **voyagr** here, one folder each, and are served at `/a/<slug>/` with a searchable gallery at `/`. There is no backend for artefacts: nginx only hands out files.

## How it fits together

```
agent ──MCP──▶ artechive-intake ──validate, lint, review──▶ commit to voyagr main
                                                                   │
browser ◀── nginx (artechive) ◀── artechive-sync (pulls every 5 min, validates, swaps in)
```

- [docs/artefact-rules.md](docs/artefact-rules.md): what an artefact must be.
- [docs/extensions.md](docs/extensions.md): adding prebuilt static sites beside the artefacts.
- [docs/deploy.md](docs/deploy.md): running it in production.
- [AGENTS.md](AGENTS.md): working on this repo.
- [docs/plan/index.html](docs/plan/index.html): the design plan, with diagrams of the flow, submission states and containers. Open it in a browser.

## Keeping an artefact

Ask an agent to keep it. Agents follow the [artefact-intake skill](.llms/skills/artefact-intake/SKILL.md) and submit through the intake service's MCP tools, or through `scripts/artechive` if they don't have MCP. You need a Forgejo token with the `read:user` scope and write access to voyagr. [docs/deploy.md](docs/deploy.md#connecting-an-agent) shows how to connect.

An artefact can build on two shared things, both optional:

- **Templates** give artefacts of one kind the same layout. Agents ask for them with `list_templates` and fill in only the files a template names. `examples/fiddle` is the one for code snippets: three editable panes, a live preview and copy buttons.
- **The theme**, `/theme.css`, is the library's colours as CSS variables, for light and dark. Any artefact can link to it or import it.

Both are described in [docs/artefact-rules.md](docs/artefact-rules.md).

## Your own copy

Artechive is shared as is and other installs aren't supported. To run your own, give your coding agent the prompt in [docs/build-your-own.md](docs/build-your-own.md). It adapts this repo to your git host, proxy and model.

## Local preview

```sh
docker compose -f compose.dev.yaml up --build   # http://127.0.0.1:8080, serving examples/
sh scripts/validate.sh -d examples              # needs jq
```
