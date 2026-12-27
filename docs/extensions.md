# Extensions

An extension is a folder of prebuilt static files with a manifest. Artechive serves it at a path of its own, beside `/a/`. The person running Artechive chooses which extensions to install, and deploys them together with Artechive.

The extension's own repo builds the finished folder. Artechive checks it and copies it into its web image. Artechive never runs an extension's build, and an extension can't run code on the server, add containers, or add artefact types to intake.

## Installing one

1. Copy the built folder into `extensions/`, for example `extensions/aguifer/`. Git ignores everything in there.
2. List it in `artechive.json`.
3. Build the image: `docker compose -f compose.dev.yaml up --build` locally, or `deploy/compose.yaml` in production.

`deploy/web.Dockerfile` runs `scripts/install-extensions.sh`, and the build fails with a list of every problem if an extension breaks a rule. To check without building an image:

```sh
sh scripts/install-extensions.sh -c artechive.json -s site -o "$(mktemp -d)"
```

To try it with the test fixture, copy `test/fixtures/extensions/hello` to `extensions/hello` and list `extensions/hello`.

## The installer's choice: `artechive.json`

This file sits at the root of the Artechive checkout. The extension suggests its path, and the person deploying decides.

```json
{
  "extensions": [
    { "path": "extensions/aguifer", "mount": "/agua" }
  ]
}
```

- `path` is required and relative to `artechive.json`. The image build only sees `extensions/`, so keep extensions there.
- `mount` is optional. Without it, the manifest's `defaultMount` is used.
- An empty list is valid, and gives Artechive without extensions.

## The extension folder

```
extensions/aguifer/
  extension.json      manifest, required
  index.html          entry page, required
  assets/...          anything the page needs, linked by relative path
```

Other files are copied and served as they are. Symlinks are refused.

## The manifest: `extension.json`

```json
{
  "manifestVersion": 1,
  "name": "aguifer",
  "version": "0.1.0",
  "title": "Aguifer",
  "description": "Solved, reusable code snippets for agents and people.",
  "defaultMount": "/agua",
  "source": {
    "repository": "https://github.com/hsimah-services/aguifer",
    "commit": "<full commit hash the folder was built from>"
  }
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `manifestVersion` | yes | The number `1` |
| `name` | yes | Lowercase kebab-case, unique among installed extensions |
| `version` | yes | `MAJOR.MINOR.PATCH` |
| `title` | yes | Non-empty, shown to people |
| `description` | yes | One or two sentences |
| `defaultMount` | yes | One path segment: `/` plus lowercase kebab-case |
| `source` | no | `repository` and `commit`, both strings |

Unknown fields are an error, so typos are caught early.

## Mounts

Two extensions can't share a mount. These are reserved: `/a`, `/api`, `/mcp`, `/preview`, `/skills`, `/healthz`, and the name of anything already in `site/`.

Also avoid mounts that start with `/mcp`, such as `/mcp-tools`. The installer accepts them, but the Caddy route in [deploy.md](deploy.md) sends `/mcp*` to intake.

## Serving rules

- The page lives at `<mount>/`. `<mount>` without the slash redirects to it.
- The extension must work at any mount, so all its links to its own files are relative. In-page navigation uses the URL hash.
- `/` always means the Artechive library, and an extension may link to it.
- Pages get Artechive's existing Content Security Policy: nothing from other hosts, no `eval`, no `new Function`, no WebAssembly. Inline scripts, `data:` and `blob:` are allowed. The policy is not loosened for extensions.
- All pages share one origin, so an extension prefixes its `localStorage` keys with its name, for example `aguifer:playground`.

## What Artechive publishes: `/extensions.json`

```json
[
  {
    "name": "aguifer",
    "version": "0.1.0",
    "title": "Aguifer",
    "description": "Solved, reusable code snippets for agents and people.",
    "mount": "/agua"
  }
]
```

The gallery reads this to add a link per extension to its header. With no extensions installed it is `[]`.
