---
name: artefact-intake
description: Keep a small self-contained web page (HTML/CSS/JS) or Markdown document in artechive, the archive for what agents make. Use when the user wants to keep, save, archive, add, update or delete an artefact, or hands you a page or document to store, whether pasted, a local file, a claude.ai artifact link, or something built earlier in the conversation. Also use when asked to build a small tool or page "for artechive", or to save a reusable browser component or code snippet.
---

# Artefact intake

Artefacts are submitted to the artechive intake service, which checks them, has a local model review them, and commits them to the voyagr repo with the user as author. You never push to voyagr yourself.

## How to reach the service

- **MCP** (preferred): tools `get_rules`, `list_templates`, `preview_artefact`, `submit_artefact`, `get_submission`, `list_artefacts`, `get_artefact` and `delete_artefact` from the `artechive` server. If they aren't available, tell the user how to add the server (below) or use the CLI.
- **CLI**: `artechive` (curl and jq). Download it from `https://artefacts.example.com/skills/artechive`. It needs `ARTECHIVE_TOKEN` set to the user's Forgejo token. (The copy in the artechive repo, `scripts/artechive`, also needs `ARTECHIVE_URL`.) Run `artechive help` to see the commands.

Adding the MCP server to Claude Code (the user runs this, with their own token, which needs only the `read:user` scope):

```sh
claude mcp add --transport http artechive https://artefacts.example.com/mcp --header "Authorization: Bearer <forgejo token>"
```

Setup for other harnesses (Codex, pi and more) is at `https://artefacts.example.com/agents/`, and as plain text at `/llms.txt`.

## Steps

1. **Read the rules** with `get_rules` (or `artechive rules`). They are short, and they decide whether a submission passes.

2. **Find the source.**
   - **Pasted HTML or Markdown:** use it as given.
   - **A local file or folder:** read every file you'll send.
   - **A claude.ai artifact link:** read it with the artifacts tool (`read_artifact`) if you have one; otherwise ask the user to paste it.
   - **Something to build now, or a component or code snippet:** call `list_templates` (or `artechive templates`) first. If one fits, use it (see below), so that similar things share one layout.
   - **Something to build that no template fits:** build it to the rules from the start: one `index.html` with inline CSS and JS, no libraries unless they're really needed, light and dark mode, works at 400px wide, top-right corner kept clear (see step 3), and sample content that shows it working. If the user wants it to look like the library, use the artechive theme (see step 3).

   **Using a template:** write only the files it lists, following its note on each, and set `from_template` to its slug in `meta` and `kind` to its kind. The service adds the rest of the page, so don't fetch the template or send its other files. If the source is one page with everything inline, split it into those files. Leave out a listed file that would be empty.

3. **Shape it.**
   - Vendor anything loaded from another host: download it into `vendor/` at the exact version used, keep its licence file next to it, and point the page at `./vendor/...`. Read what you download.
   - Replace web fonts with a system font stack, or vendor the font file and its licence.
   - Make root-absolute paths (`/x.js`) relative (`./x.js`). Only `/` and `/theme.css` are allowed.
   - Remove anything that needs a server or another host. If the page can't work without one, tell the user it doesn't fit artechive.
   - Strip secrets, tokens and personal details from the content and the sample data.
   - **Keep the top-right corner clear.** Artechive puts its logo button there on every HTML page: a 42px square, 10px in from the top and right edges, fixed while scrolling. Don't put buttons, controls or anything the user must read in the top-right 60×60px. Pad a top bar on the right, or put its actions on the left. If the page really needs the whole screen (a kiosk, a teleprompter, a game), set `hide_library_button: true` in `meta` instead.
   - **Tab icon (optional):** pages without one get artechive's icon automatically. To use your own, put the file in the folder and link it relatively, e.g. `<link rel="icon" href="./icon.svg">`.
   - **Theme (optional):** to match the library's look, link the shared theme with `<link rel="stylesheet" href="/theme.css">`, or `@import url(/theme.css);` at the top of a stylesheet, and use its variables (`--bg`, `--ink`, `--soft`, `--panel`, `--line`, `--acc`, `--on-acc`, `--deep`, `--warn`, and the palette colours). It sets colours and fonts only, and handles light and dark. If the page must keep today's colours, or work away from artechive, copy `https://artefacts.example.com/theme.css` into the folder and link that instead. In a snippet made from a template, put the import at the top of its stylesheet, so that anyone copying the code sees it's needed.
   - Otherwise leave the look and behaviour alone. Intake isn't a redesign; if you fix something clearly broken, say so.

4. **Name and describe it.** Pick a short kebab-case slug that says what it does (`mirror-teleprompter`, not `tool-1`). Slugs are permanent URLs and deleted slugs are retired, so confirm the slug with the user unless it's obvious. Check `list_artefacts` for clashes and reuse existing tags. Write `meta`: `title`, `description` (what it does and when you'd use it), `tags`, `made_with` (e.g. "Claude"), and `prompt` (the original ask, without personal details). Add `hide_library_button: true` only when the page needs the top-right corner (see step 3). The service writes `artefact.json` and the date.

5. **Preview it** when the user wants to try it first, or when you're unsure it works under the real server: `preview_artefact({slug, kind, meta, files})` (or `artechive preview DIR`). It runs the rule checks and lint, not the model review, and serves the artefact at a private URL for about an hour without committing anything. Give the user the URL, fix what they or the findings point out, then submit the same files.

6. **Submit** with `submit_artefact({slug, kind, meta, files})`. Each file is `{path, content}`; binary files take `encoding: "base64"`. With the CLI, put the files and an `artefact.json` holding the meta in a folder, then run `artechive submit DIR`.

7. **Wait for the result.** Poll `get_submission(id)` every 15–30 seconds. The model review can take a few minutes. (The CLI waits for you.)
   - **committed:** give the user the URL. It's live within about 5 minutes.
   - **unchanged:** what you sent matches what's already published, so nothing was committed.
   - **rejected:** errors can't be overridden. Fix them and submit again, or explain to the user why it can't be kept.
   - **blocked:** show the user every warning. Fix what you can and resubmit. Only if the user, having seen the warnings, still wants it as it is, resubmit with `force: {reason}`, giving their reason in their words. Never force on your own judgement. The reason and the overridden warnings are recorded in the commit.
   - **error:** a service problem (for example, the reviewer was unreachable). Tell the user and try again later.

## Changing or removing one

- **Update:** `get_artefact(slug)` (or `artechive get SLUG DIR`), edit it, then submit **every** file again with `clobber_slug: true` (`--clobber-slug`). The folder is replaced as a whole and its `created` date is kept. If its meta has `from_template`, keep that and send only the files that came with content; the others come from the template.
- **Make a template:** only when the user asks for one. The rules say what a template's page has to do.
- **Delete:** only when the user asks. `delete_artefact(slug, reason)`. The slug is retired for good, and its URL says "removed" with the reason. A maintainer can undo it with a git revert.
