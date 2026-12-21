// Starts the intake service (from source) against the fake Forgejo on a fixed
// port, for trying scripts/artechive by hand. Review is off. Ctrl+C to stop.
//   node test/cli.harness.ts 3998

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FakeForgejo } from './fake-forgejo.ts';
import { Auth } from '../src/auth.ts';
import type { Config } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { Forgejo } from '../src/forgejo.ts';
import { createHttpServer } from '../src/http.ts';
import { lintCheck, loadPolicy } from '../src/lint.ts';
import { IntakeService } from '../src/service.ts';

const root = resolve(import.meta.dirname, '../..');
const fj = new FakeForgejo();
await fj.start();
fj.tokens.set('dev-token', { login: 'dev', full_name: 'Dev', email: 'dev@test', permission: 'write' });
fj.put('retired.json', '[]\n');
const cfg = {
  publicUrl: 'http://127.0.0.1', forgejoUrl: fj.url, voyagrRepo: 'svc/voyagr', voyagrBranch: 'main', botToken: 'bot-token', botName: 'bot', botEmail: 'bot@test',
  scriptsDir: `${root}/scripts`, rulesPath: `${root}/docs/artefact-rules.md`, catalogUrl: 'http://127.0.0.1:1/none', maxBundleBytes: 2 * 1024 * 1024, maxFiles: 200, retentionDays: 180,
  previewDir: mkdtempSync(join(tmpdir(), 'artechive-previews-')), previewTtlMinutes: 60, maxPreviews: 50,
} as Config;
console.log(`previews are written to ${cfg.previewDir}`);
const forgejo = new Forgejo(fj.url, 'svc/voyagr', 'bot-token', 'main');
const service = new IntakeService(cfg, forgejo, new Store(':memory:'), [lintCheck(await loadPolicy(`${root}/intake/policy.json`))]);
createHttpServer(service, new Auth(forgejo, ['write'])).listen(Number(process.argv[2] ?? 3998), '127.0.0.1');
setInterval(() => console.log(`commits: ${fj.commits.map((c) => c.message.split('\n')[0]).join(' | ')}`), 5000);
