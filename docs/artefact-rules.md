# Artefact rules

An artefact is one small, self-contained page (HTML/CSS/JS) or document (Markdown) that an agent made and someone wants to keep. Artefacts live in the **voyagr** repo (`example-org/voyagr`), one folder each. Artechive serves them at `https://artefacts.example.com/a/<slug>/`. There is no backend: the server only hands out files.

To add, update or delete one, use the artechive intake service (MCP at `https://artefacts.example.com/mcp`). Don't push to voyagr directly. The intake service runs these checks, then a lint pass and a model review, and commits for you with you as the author.

`scripts/validate.sh` enforces the rules marked ✔. Artechive's sync refuses to publish a voyagr commit that fails them.

## Rules

1. ✔ **One folder, one slug.** `artefacts/<slug>/`, where the slug is lowercase kebab-case (`mirror-teleprompter`). The slug is the URL, so it is **never renamed**. A deleted slug goes into `retired.json` and can **never be reused**: its URL answers "this artefact was removed".
2. ✔ **One entry file:** `index.html` for a page or `index.md` for a document. Never both. A Markdown artefact opens in the shared viewer at `/md/`.
3. ✔ **Self-contained and relative.** Everything the page needs sits inside its folder and is referenced by relative path (`./app.js`, `img/a.png`). Don't use root-absolute paths (`/x.js`), with two exceptions: `href="/"`, which links back to the gallery, and `/theme.css`, the shared theme (below). There is no build step: no npm, no bundler, no `package.json`, no `node_modules`.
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
   | `hide_library_button` | no | `true` to leave out the library button (below) on this page. Only for pages that need the whole screen |
   | `template` | no | Makes this artefact a template (below). `{"use_for": "...", "files": {"path": "what goes in it"}}` |
   | `from_template` | no | Slug of the template this artefact was made from. Never together with `template` |
   | `submitted_by` | no | Set by the intake service: the Forgejo user who submitted it |

**Keep the top-right corner clear.** Artechive puts a small logo button in the top-right corner of every HTML artefact's page: 42px square, 10px from the top and right edges, fixed while scrolling. Hovering or tapping it opens a menu with a link back to the library, a link to the artefact's source in voyagr, and the details from `artefact.json`. Don't put controls or anything people must read in the top-right 60×60px. If a page truly needs the whole screen, set `"hide_library_button": true` in `artefact.json`. The button lives in a shadow root and is added through a `<script>` just after `<head>`, so keep a `<head>` tag and don't rely on being the only script on the page. People can also hide it themselves, one artefact at a time.

**Tab icon.** A page that doesn't declare `<link rel="icon">` gets artechive's icon. To use your own, keep the file in your folder and link it relatively (`<link rel="icon" href="./icon.svg">`).

**Theme (optional).** To match the library's look, add `<link rel="stylesheet" href="/theme.css">` to the page, or `@import url(/theme.css);` at the top of a stylesheet, and use its variables: `--bg`, `--ink`, `--soft`, `--panel`, `--line`, `--acc`, `--on-acc`, `--deep`, `--on-deep`, `--warn`, the palette colours (`--night`, `--forest`, `--moss`, `--fern`, `--leaf`, `--sprout`, `--parch`, `--gold`, `--bark`, `--plum`), `--sans` and `--mono`. It sets colours and font stacks only, and follows light and dark mode. Its variables are never renamed or removed, but the colours can change, and your page changes with them. If it must keep today's colours, or work away from artechive, copy `https://artefacts.example.com/theme.css` into your folder and link that relatively instead.

Linking the theme also turns on dark mode for the page: a viewer who prefers dark gets a dark background and light text by default. So take both from the theme (`body{background:var(--bg);color:var(--ink)}`) rather than fixing one of them.

A good artefact also works on a phone (around 400px wide), works in both light and dark mode, and starts with useful sample content rather than a blank screen.

## Templates

A template is an artefact that others are made from, so that things of one kind, such as code snippets, share a layout. It's an ordinary page that works on its own, and its `artefact.json` says what it's for and which files to fill in:

```json
"template": {
  "use_for": "Reusable browser code that people will want to try and copy.",
  "files": {
    "snippet.html": "The markup that goes inside <body>, with sample content.",
    "snippet.css": "The styles. Leave this file out if there are none."
  }
}
```

**Using one.** Call `list_templates` before building something new. If one fits, write only the files it lists, and submit them with its `kind` and with `from_template` set to its slug in `meta`. The service copies every other file from the template, unchanged, and refuses your own version of one. You can add files that your part uses, such as an image or a library in `vendor/`. A listed file you don't send is left out, not filled with the template's sample. If the layout doesn't suit, leave out `from_template` and send a whole page.

**Theme colours in a snippet.** The page of the code snippet template (the fiddle) gives its preview the theme's variables, so `var(--acc)` works there without an import. Still put `@import url(/theme.css);` at the top of `snippet.css` when a snippet uses them, so that someone who copies the code can see what it needs. The import also makes the preview follow the viewer's dark mode. Without it the preview stays light.

**Changing one made from a template.** `get_artefact` leaves out the content of the files that came from the template. Edit the others and resubmit them with the same `from_template`. This also picks up the template's current version. Changing a template doesn't change the artefacts already made from it: each has its own copy, so it keeps working whatever happens to the template.

**Making one.** Do this only when the user asks. Add `template` to `meta` and send every file, including a sample of each file to be filled in (✔ they must exist). The page should:

- load those files by relative path, and cope when one is missing;
- take its title from `./artefact.json`, since its HTML is the same in every copy;
- include its own path in any `localStorage` key, because all artefacts share one origin and would otherwise overwrite each other.

## voyagr layout

```
artefacts/<slug>/     one folder per artefact
retired.json          [{slug, deleted: "YYYY-MM-DD", by, reason}] for every deleted slug
artechive.json        optional settings for the service: {"repo_uri": "https://..."}, this repo's web page
```

## Trying it first

`preview_artefact` takes the same arguments as `submit_artefact` (without `clobber_slug` or `force`). It runs the rule checks and lint, but not the model review, and if the rule checks pass it serves the artefact at `https://artefacts.example.com/preview/<token>/` for an hour, under the same Content-Security-Policy as `/a/<slug>/`. Nothing is committed or listed, and the URL can't be guessed, but anyone you give it to can open it. Previews are removed when they expire. The REST mirror is `POST /api/previews`; the CLI is `artechive preview DIR`.

## What happens when you submit

`submit_artefact` returns a submission id. Poll `get_submission` until the status settles:

1. **Rule checks** (`validate.sh`, the rules above). Any error **rejects** the submission.
2. **Lint**, set by `intake/policy.json`. Errors reject; warnings block. Today:
   - **Errors:** loading or contacting another host (`<script src>`, stylesheets, media, `fetch`, `WebSocket`, `sendBeacon`, `import`, CSS `url()` and `@import`); forms posting off-site; `eval`, `new Function` and string timers; service workers.
   - **Warnings:** `document.write`; `document.cookie`; `localStorage.clear()` (it wipes every artefact's data, because all artefacts share one origin, so remove only your own keys); JavaScript that doesn't parse; invalid HTML; raw `<script>`, `<iframe>` or `on…=` handlers in Markdown.
3. **Model review** by a local model, looking for what patterns miss: data leaving the page, imitation logins or credential forms, obfuscated code, interference with other artefacts, harmful content or personal data. It reads up to about 100 KB of code and text outside `vendor/`, so put third-party libraries in `vendor/`.

Outcomes:

- **committed:** it's live within about 5 minutes.
- **unchanged:** it matches what's already published, so there was nothing to commit.
- **rejected:** fix the errors and submit again. Errors can't be overridden.
- **blocked:** fix the warnings and submit again. If the user has seen the warnings and still wants it, submit again with `force: {reason}` in their words. The reason and the overridden warnings go into the commit message.
- **error:** something failed on the service's side (for example, the reviewer was unreachable). Try again later.

To change an artefact, fetch it with `get_artefact`, edit it, and submit every file again with `clobber_slug: true`. To remove one, use `delete_artefact` with a reason. Its slug is then retired for good.
