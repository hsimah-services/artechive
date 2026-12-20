# Artefact rules

An artefact is one small, self-contained page (HTML/CSS/JS) or document (Markdown) that an agent made and someone wants to keep. Artefacts live in the **voyagr** repo (`hsimah-services/voyagr`), one folder each. Artechive serves them at `https://artefacts.loft.hsimah.com/a/<slug>/`. There is no backend: the server only hands out files.

To add, update or delete one, use the artechive intake service (MCP at `https://artefacts.loft.hsimah.com/mcp`). Don't push to voyagr directly. The intake service runs these checks, then a lint pass and a model review, and commits for you with you as the author.

`scripts/validate.sh` enforces the rules marked ✔. Artechive's sync refuses to publish a voyagr commit that fails them.

## Rules

1. ✔ **One folder, one slug.** `artefacts/<slug>/`, where the slug is lowercase kebab-case (`mirror-teleprompter`). The slug is the URL, so it is **never renamed**. A deleted slug goes into `retired.json` and can **never be reused**: its URL answers "this artefact was removed".
2. ✔ **One entry file.** `index.html` for a page, or `index.md` for a document, never both. A Markdown artefact opens in the shared viewer at `/md/`.
3. ✔ **Self-contained and relative.** Everything the page needs sits inside its folder and is referenced by relative path (`./app.js`, `img/a.png`). Don't use root-absolute paths (`/x.js`). The one exception is `href="/"`, which links back to the gallery. There is no build step: no npm, no bundler, no `package.json`, no `node_modules`.
4. ✔ **No outside network.** Never load scripts, styles, fonts or images from another host (CDNs, Google Fonts) and never `fetch` another host. Download any library into `vendor/` inside the folder, pinned to an exact version, keeping its licence file next to it. Use system fonts, or vendor a font file. The server sends this Content-Security-Policy on every response, so a CDN link simply won't work:

   ```
   default-src 'self' 'unsafe-inline' data: blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'
   ```

   There is no `'unsafe-eval'`, so neither the page nor its libraries can use `eval` or `new Function`. Ordinary `<a href="https://...">` links are fine.
5. **No backend.** The page must work as static files. It can keep a single viewer's state in `localStorage` (wrapped in try/catch), but it can't depend on server state.
6. ✔ **Small and clean.** Keep a folder under about 1 MB (larger gives a warning). No symlinks. ✔ Nothing that looks like a secret or API key. Don't include personal data about real people.
7. ✔ **`artefact.json` describes it.** These keys are allowed, and no others:

   | key | required | value |
   |---|---|---|
   | `title` | yes | Short human name, sentence case |
   | `description` | yes | One or two sentences: what it does and when you'd use it |
   | `created` | yes | `YYYY-MM-DD`, the day it was added |
   | `tags` | no | Array of lowercase kebab-case strings, e.g. `["video", "tool"]` |
   | `made_with` | no | Which agent or model made it, e.g. `"Claude"` |
   | `prompt` | no | The original ask, in a sentence or two, without personal details |
   | `submitted_by` | no | Set by the intake service: the Forgejo user who submitted it |

A good artefact also works on a phone (around 400px wide), works in both light and dark mode, and starts with useful sample content rather than a blank screen.

## voyagr layout

```
artefacts/<slug>/     one folder per artefact
retired.json          [{slug, deleted: "YYYY-MM-DD", by, reason}] for every deleted slug
```
