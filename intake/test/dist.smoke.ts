// Runs the built bundle (dist/server.mjs) against the fake Forgejo and submits
// one artefact over REST, so bundling problems (dynamic requires, presets)
// show up in CI rather than in production. Run after `npm run build`.

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { FakeForgejo } from './fake-forgejo.ts';

const root = resolve(import.meta.dirname, '../..');
const fj = new FakeForgejo();
await fj.start();
fj.tokens.set('t', { login: 'alice', full_name: 'Alice', email: 'a@test', permission: 'write' });
fj.put('retired.json', '[]\n');

const port = 3000 + Math.floor(Math.random() * 1000);
const child = spawn(process.execPath, [join(root, 'intake/dist/server.mjs')], {
  env: {
    ...process.env, PORT: String(port), PUBLIC_URL: 'https://artefacts.test', FORGEJO_URL: fj.url, VOYAGR_REPO_NAME: 'svc/voyagr', FORGEJO_BOT_TOKEN: 'bot-token', BOT_EMAIL: 'bot@test', DB_PATH: join(mkdtempSync(join(tmpdir(), 'smoke-')), 'db.sqlite'),
    SCRIPTS_DIR: join(root, 'scripts'), RULES_PATH: join(root, 'docs/artefact-rules.md'), POLICY_PATH: join(root, 'intake/policy.json'), REVIEW_PROVIDER: 'none',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});
try {
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const h = { authorization: 'Bearer t', 'content-type': 'application/json' };
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body><div id="a"></div><div id="a"></div></body></html>';
  const sub = await (await fetch(`${base}/api/submissions`, { method: 'POST', headers: h, body: JSON.stringify({ slug: 'smoke', kind: 'html', meta: { title: 'Smoke', description: 'Smoke test.' }, files: [{ path: 'index.html', content: html }] }) })).json();
  let s = sub;
  for (let i = 0; i < 100 && ['queued', 'checking', 'reviewing', 'committing'].includes(s.status); i++) {
    await new Promise((r) => setTimeout(r, 100));
    s = await (await fetch(`${base}/api/submissions/${sub.id}`, { headers: h })).json();
  }
  // html-validate ran from the bundle: the duplicate id blocks the submission.
  assert.equal(s.status, 'blocked', JSON.stringify(s));
  assert.ok(s.findings.some((f: { rule?: string }) => f.rule === 'html-valid'));
  console.log('smoke: ok');
} finally {
  child.kill();
  await fj.stop();
}
