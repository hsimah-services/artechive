---
name: artefact-intake
description: Add a small self-contained web page (HTML/CSS/JS or Markdown) to the artechive archive. Use when the user wants to keep, save, archive or add an artefact, or hands you a page to store, whether pasted HTML, a local file, a claude.ai artifact link, or something built earlier in the conversation. Also use when asked to build a new small tool or page "for artechive".
---

# Artefact intake

You are turning a page into a kept artefact in this repo. The rules it must meet are in `AGENTS.md` at the repo root (the section "The artefact rules"). Read that section before starting. `scripts/validate.sh` is the final judge.

## Find the source

Work out where the page comes from:
- **Pasted HTML or Markdown** in the conversation: use it as given.
- **A local file or folder**: read every file you will copy, before copying it.
- **A claude.ai artifact link**: read it with the artifacts tool (`read_artifact`) if one is available. Otherwise ask the user to paste the HTML.
- **Something to build now**: build it to the rules from the start: one `index.html`, inline CSS and JS, no libraries unless they're really needed, and sample content that shows it working.

## Steps

1. **Name it.** Pick a short lowercase kebab-case slug that describes what it does (`mirror-teleprompter`, not `tool-1` or `wifes-video-thing`). Check that `artefacts/<slug>/` doesn't already exist. Slugs are permanent URLs, so choose carefully and confirm the name with the user if it isn't obvious.

2. **Branch.** `git switch -c artefact/<slug>` from an up-to-date `main`.

3. **Shape it** into `artefacts/<slug>/`:
   - The entry file is `index.html`, or `index.md` for a document.
   - **External resources:** for each `<script src>`, `<link href>`, `@import`, font or image that points at another host, download it into `artefacts/<slug>/vendor/`, pinned to the exact version the page used, and keep its licence file beside it. Point the page at `./vendor/...`. Prefer the npm registry (`https://registry.npmjs.org/<pkg>/<version>`, which gives the `dist.tarball`) or the library's release files. Read what you download before you commit it.
   - Replace Google Fonts with a system font stack, or vendor the font's `.woff2` and its licence.
   - Turn root-absolute paths (`/foo.js`) into relative ones (`./foo.js`).
   - Remove anything that needs a server: form posts, API calls, `fetch` to other hosts. If the page can't work without one, stop and tell the user it doesn't fit artechive.
   - Strip secrets, tokens and personal details (names, addresses, health information) out of the content and sample data.
   - Leave the page's look and behaviour alone otherwise. Intake isn't a redesign. Fixing something that's clearly broken (for example a layout that overflows on a phone) is fine, but mention it.

4. **Describe it.** Write `artefacts/<slug>/artefact.json`:
   ```json
   {
     "title": "Mirror teleprompter",
     "description": "Type a script and read it large, scrolling and mirrored, in a mirror behind the camera.",
     "created": "YYYY-MM-DD",
     "tags": ["video", "tool"],
     "made_with": "Claude",
     "prompt": "The original ask in a sentence or two."
   }
   ```
   Use today's date for `created`. Reuse existing tags where they fit: `jq -r '.tags[]?' artefacts/*/artefact.json | sort | uniq -c`.

5. **Check it.** Run `sh scripts/validate.sh <slug>` and fix every error. A size warning is acceptable only with a reason you'll give in the PR. If Docker is available, `docker compose up -d --build` serves it at `http://127.0.0.1:8080/a/<slug>/` for a look.

6. **Commit and open a PR.** Commit only `artefacts/<slug>/` with a message like `Add <slug>: <title>`. Push the branch to `origin`. The remote is a self-hosted forge, not GitHub, so `gh` won't work. Use `tea pulls create` if it's installed; otherwise give the user the "create pull request" link that the push output prints. In the PR description, include the title, the description, where the page came from, anything you changed during intake (vendored libraries, removed CDN links) and the reason for any size warning.

## Don'ts

- Don't edit other artefacts, `catalog.json` (it's generated), or the site files as part of an intake.
- Don't rename or delete an existing artefact folder: its URL is permanent.
- Don't add a build step, `package.json` or `node_modules`.
