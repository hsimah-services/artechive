// Runs lint and the model review on a local artefact folder without
// committing anything, to try the reviewer prompt or a different model.
//
//   export REVIEW_BASE_URL=http://.../v1 REVIEW_API_KEY=...
//   node tools/try-review.ts ../examples/fiddle
//   REVIEW_MODEL=qwen3.5-122b node tools/try-review.ts DIR

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { isText, parseBundle, type InFile } from '../src/bundle.ts';
import { loadConfig } from '../src/config.ts';
import { formatFinding } from '../src/findings.ts';
import { lintBundle, loadPolicy } from '../src/lint.ts';
import { reviewCheck } from '../src/review.ts';

const dir = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !statSync(dir).isDirectory()) {
  console.error('usage: node tools/try-review.ts ARTEFACT_DIR');
  process.exit(2);
}
// Required by loadConfig, but nothing here publishes or talks to Forgejo.
for (const name of ['PUBLIC_URL', 'FORGEJO_URL', 'VOYAGR_REPO_NAME', 'FORGEJO_BOT_TOKEN', 'BOT_EMAIL']) process.env[name] ??= 'unused';
const cfg = loadConfig();

const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const files: InFile[] = walk(dir)
  .map((p) => relative(dir, p))
  .filter((p) => p !== 'artefact.json')
  .map((p) => (isText(p) ? { path: p, content: readFileSync(join(dir, p), 'utf8') } : { path: p, content: readFileSync(join(dir, p)).toString('base64'), encoding: 'base64' as const }));
let meta = { title: basename(dir), description: '(no artefact.json)' };
try {
  meta = JSON.parse(readFileSync(join(dir, 'artefact.json'), 'utf8'));
} catch {}
const kind = files.some((f) => f.path === 'index.md') ? 'md' : 'html';
const bundle = parseBundle({ slug: basename(dir), kind, meta, files }, { maxBytes: cfg.maxBundleBytes, maxFiles: cfg.maxFiles });

const lint = await lintBundle(bundle, await loadPolicy(resolve(import.meta.dirname, '../policy.json')));
console.log(`lint: ${lint.length ? '' : 'no findings'}`);
for (const f of lint) console.log(`  ${f.severity.padEnd(5)} ${formatFinding(f)}`);

const started = Date.now();
console.log(`review: ${cfg.review.model} at ${cfg.review.baseUrl} …`);
const r = await reviewCheck(cfg.review).run({ bundle, dir, prior: lint });
console.log(`review: ${r.summary} (${r.model ?? 'no model'}, ${((Date.now() - started) / 1000).toFixed(1)} s)`);
for (const f of r.findings) console.log(`  ${f.severity.padEnd(5)} ${formatFinding(f)}`);
