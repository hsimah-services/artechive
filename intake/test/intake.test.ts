import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FakeForgejo } from './fake-forgejo.ts';
import { Auth } from '../src/auth.ts';
import type { Config } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { Forgejo } from '../src/forgejo.ts';
import { createHttpServer } from '../src/http.ts';
import { IntakeService, type Check } from '../src/service.ts';
import { BundleError, parseBundle } from '../src/bundle.ts';
import { submitMessage } from '../src/message.ts';

const repoRoot = resolve(import.meta.dirname, '../..');
const page = (body: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
const meta = { title: 'Test page', description: 'A page for tests.', tags: ['test'] };

describe('bundle', () => {
  const limits = { maxBytes: 1000, maxFiles: 5 };
  test('accepts a plain page', () => {
    const b = parseBundle({ slug: 'ok-page', kind: 'html', meta, files: [{ path: 'index.html', content: page('hi') }] }, limits);
    assert.equal(b.files.length, 1);
  });
  test('reports every problem at once', () => {
    assert.throws(
      () =>
        parseBundle(
          {
            slug: 'Bad_Slug',
            kind: 'html',
            meta,
            files: [
              { path: '../x.html', content: '' },
              { path: 'artefact.json', content: '{}' },
              { path: '.env', content: '' },
            ],
          },
          limits,
        ),
      (e: unknown) => {
        assert.ok(e instanceof BundleError);
        for (const s of ['kebab-case', '../x.html', 'artefact.json is written', '.env', 'needs index.html']) assert.match(e.message, new RegExp(s.replace('.', '\\.')));
        return true;
      },
    );
  });
  test('enforces the size limit', () => {
    assert.throws(() => parseBundle({ slug: 'big', kind: 'html', meta, files: [{ path: 'index.html', content: 'x'.repeat(2000) }] }, limits), /limit is 1000/);
  });
});

describe('commit message', () => {
  test('records a forced warn with reason and overridden findings', () => {
    const msg = submitMessage({
      action: 'add', slug: 's', title: 'T', description: 'D.', submissionId: 'sub_1', submittedBy: 'alice',
      validate: 'pass (0 error(s), 0 warning(s))', lint: 'warn (1)', review: 'warn', reviewModel: 'gpt-oss-120b', verdict: 'warn',
      forced: { by: 'alice', reason: 'We need localStorage for this one, it is a notes tool.' },
      findings: [{ source: 'lint', severity: 'warn', rule: 'no-local-storage', file: 'index.html', line: 3, message: 'localStorage use' }],
    });
    assert.match(msg, /^Add s: T\n/);
    assert.match(msg, /Review: warn, forced by alice/);
    assert.match(msg, /Review-model: gpt-oss-120b/);
    assert.match(msg, /Force reason:\n  We need localStorage/);
    assert.match(msg, /Overridden findings:\n- \[lint no-local-storage\] index\.html:3 localStorage use/);
  });
});

describe('intake service', () => {
  const fj = new FakeForgejo();
  let server: Server;
  let base = '';
  let store: Store;
  let service: IntakeService;
  const previewDir = join(mkdtempSync(join(tmpdir(), 'intake-test-')), 'previews');
  // A stand-in for lint/review: warns when the page says WARNME.
  const check: Check = {
    name: 'review',
    async run({ bundle }) {
      const warn = bundle.files.some((f) => f.data.toString().includes('WARNME'));
      return {
        model: 'test-model',
        findings: warn ? [{ source: 'review', severity: 'warn', message: 'looks risky' }] : [],
      };
    },
  };

  before(async () => {
    await fj.start();
    fj.tokens.set('alice-token', { login: 'alice', full_name: 'Alice', email: 'alice@example.test', permission: 'write' });
    fj.tokens.set('reader-token', { login: 'reader', full_name: 'Reader', email: '', permission: 'read' });
    fj.put('README.md', '# voyagr\n');
    fj.put('retired.json', '[]\n');
    fj.put('artefacts/existing/index.html', page('old'));
    fj.put('artefacts/existing/old.css', 'body{}');
    fj.put('artefacts/existing/artefact.json', JSON.stringify({ title: 'Existing', description: 'x', created: '2026-01-02' }));
    const cfg: Config = {
      port: 0, publicUrl: 'https://artefacts.test', forgejoUrl: fj.url, voyagrRepo: 'svc/voyagr', voyagrBranch: 'main',
      botToken: 'bot-token', botName: 'artechive-bot', botEmail: 'bot@test', dbPath: ':memory:',
      scriptsDir: `${repoRoot}/scripts`, rulesPath: `${repoRoot}/docs/artefact-rules.md`, policyPath: '', catalogUrl: '',
      maxBundleBytes: 1024 * 1024, maxFiles: 50, retentionDays: 180, allowedPermissions: ['write', 'admin', 'owner'],
      previewDir, previewTtlMinutes: 60, maxPreviews: 3,
      review: { provider: 'none', baseUrl: '', apiKey: '', model: '', fallbackModel: '', timeoutMs: 1000, maxChars: 1000 },
    };
    store = new Store(':memory:');
    const forgejo = new Forgejo(cfg.forgejoUrl, cfg.voyagrRepo, cfg.botToken, cfg.voyagrBranch);
    // The stand-in check plays lint here too, so previews (which run only lint) see its warnings.
    service = new IntakeService(cfg, forgejo, store, [{ ...check, name: 'lint' }, check]);
    server = createHttpServer(service, new Auth(forgejo, cfg.allowedPermissions));
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.close();
    await fj.stop();
    rmSync(join(previewDir, '..'), { recursive: true, force: true });
  });

  async function mcp(token = 'alice-token') {
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
  }
  async function call(client: Client, name: string, args: Record<string, unknown>) {
    const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    const text = r.content[0].text;
    return { isError: !!r.isError, text, json: () => JSON.parse(text) };
  }
  async function settle(client: Client, id: string) {
    for (let i = 0; i < 100; i++) {
      const s = (await call(client, 'get_submission', { id })).json();
      if (!['queued', 'checking', 'reviewing', 'committing'].includes(s.status)) return s;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('submission never settled');
  }

  test('lists the seven tools', async () => {
    const c = await mcp();
    const { tools } = await c.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['delete_artefact', 'get_artefact', 'get_rules', 'get_submission', 'list_artefacts', 'preview_artefact', 'submit_artefact']);
    assert.match((await call(c, 'get_rules', {})).text, /# Artefact rules/);
    await c.close();
  });

  test('rejects missing and under-privileged tokens', async () => {
    assert.equal((await fetch(`${base}/api/submissions/x`)).status, 401);
    assert.equal((await fetch(`${base}/api/submissions/x`, { headers: { authorization: 'Bearer nope' } })).status, 401);
    const r = await fetch(`${base}/api/submissions/x`, { headers: { authorization: 'Bearer reader-token' } });
    assert.equal(r.status, 403);
    assert.match((await r.json()).error, /"read" access/);
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', body: '{}' })).status, 401);
  });

  test('reports a Forgejo refusal to the caller instead of "internal error"', async () => {
    fj.tokens.set('carol-token', { login: 'carol', full_name: 'Carol', email: '', permission: 'write' });
    fj.permissionStatus = 403;
    try {
      const r = await fetch(`${base}/api/submissions/x`, { headers: { authorization: 'Bearer carol-token' } });
      assert.equal(r.status, 502);
      assert.match((await r.json()).error, /Administrator access.*"All"/);
    } finally {
      fj.permissionStatus = null;
    }
  });

  test('serves the rules without a token, and only the rules', async () => {
    const r = await fetch(`${base}/api/rules`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /^text\/markdown/);
    assert.match(await r.text(), /# Artefact rules/);
    assert.equal((await fetch(`${base}/api/artefacts`)).status, 401);
    assert.equal((await fetch(`${base}/api/rules`, { method: 'POST' })).status, 401);
  });

  test('commits a passing artefact as the submitter', async () => {
    const c = await mcp();
    const sub = (await call(c, 'submit_artefact', { slug: 'new-page', kind: 'html', meta, files: [{ path: 'index.html', content: page('hello') }, { path: 'img/dot.png', content: Buffer.from([137, 80, 78, 71]).toString('base64'), encoding: 'base64' }] })).json();
    assert.equal(sub.status, 'queued');
    const done = await settle(c, sub.id);
    assert.equal(done.status, 'committed', JSON.stringify(done));
    assert.equal(done.verdict, 'pass');
    const commit = fj.commits.at(-1)!;
    assert.deepEqual(commit.author, { name: 'Alice', email: 'alice@example.test' });
    assert.equal(commit.committer.name, 'artechive-bot');
    assert.match(commit.message, /^Add new-page: Test page/);
    assert.match(commit.message, /Validate: pass/);
    assert.match(commit.message, /Review-model: test-model/);
    assert.match(commit.message, new RegExp(`Submission: ${sub.id}`));
    const aj = JSON.parse(fj.files.get('artefacts/new-page/artefact.json')!.toString());
    assert.equal(aj.submitted_by, 'alice');
    assert.match(aj.created, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual([...fj.files.get('artefacts/new-page/img/dot.png')!], [137, 80, 78, 71]);
    await c.close();
  });

  test('needs clobber_slug: true to replace, then keeps created and removes dropped files', async () => {
    const c = await mcp();
    const args = { slug: 'existing', kind: 'html', meta, files: [{ path: 'index.html', content: page('new') }] };
    const first = await call(c, 'submit_artefact', args);
    assert.ok(first.isError);
    assert.match(first.text, /already exists.*clobber_slug: true/);
    const done = await settle(c, (await call(c, 'submit_artefact', { ...args, clobber_slug: true })).json().id);
    assert.equal(done.status, 'committed', JSON.stringify(done));
    assert.equal(done.action, 'clobber');
    assert.ok(!fj.files.has('artefacts/existing/old.css'));
    assert.equal(JSON.parse(fj.files.get('artefacts/existing/artefact.json')!.toString()).created, '2026-01-02');
    assert.match(fj.commits.at(-1)!.message, /^Clobber existing:/);
    const before = fj.commits.length;
    const same = await settle(c, (await call(c, 'submit_artefact', { ...args, clobber_slug: true })).json().id);
    assert.equal(same.status, 'unchanged');
    assert.equal(fj.commits.length, before);
    await c.close();
  });

  test('rejects what validate.sh rejects, without reviewing', async () => {
    const c = await mcp();
    const before = fj.commits.length;
    const sub = (await call(c, 'submit_artefact', { slug: 'cdn-page', kind: 'html', meta, files: [{ path: 'index.html', content: page('<script src="https://cdn.example.com/x.js"></script>') }] })).json();
    const done = await settle(c, sub.id);
    assert.equal(done.status, 'rejected');
    assert.ok(done.findings.some((f: { source: string; severity: string }) => f.source === 'validate' && f.severity === 'error'));
    assert.equal(done.review_model, null);
    assert.equal(fj.commits.length, before);
    await c.close();
  });

  test('blocks on warnings, and commits when forced with a reason', async () => {
    const c = await mcp();
    const args = { slug: 'risky', kind: 'html', meta, files: [{ path: 'index.html', content: page('WARNME') }] };
    const blocked = await settle(c, (await call(c, 'submit_artefact', args)).json().id);
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.verdict, 'warn');
    assert.ok(!fj.files.has('artefacts/risky/index.html'));

    const short = await call(c, 'submit_artefact', { ...args, force: { reason: 'yes' } });
    assert.ok(short.isError);

    const forced = await settle(c, (await call(c, 'submit_artefact', { ...args, force: { reason: 'Alice reviewed the warning and it is a false positive.' } })).json().id);
    assert.equal(forced.status, 'committed', JSON.stringify(forced));
    const msg = fj.commits.at(-1)!.message;
    assert.match(msg, /Review: warn, forced by alice/);
    assert.match(msg, /Force reason:\n  Alice reviewed/);
    assert.match(msg, /Overridden findings:\n- \[review\] looks risky/);
    await c.close();
  });

  test('deletes, retires the slug, and refuses to reuse it', async () => {
    const c = await mcp();
    const del = (await call(c, 'delete_artefact', { slug: 'new-page', reason: 'Only a test page.' })).json();
    assert.equal(del.status, 'committed', JSON.stringify(del));
    assert.ok(![...fj.files.keys()].some((k) => k.startsWith('artefacts/new-page/')));
    const retired = JSON.parse(fj.files.get('retired.json')!.toString());
    assert.equal(retired[0].slug, 'new-page');
    assert.equal(retired[0].by, 'alice');
    assert.match(fj.commits.at(-1)!.message, /^Delete new-page\n\nOnly a test page\./);

    const again = await call(c, 'submit_artefact', { slug: 'new-page', kind: 'html', meta, files: [{ path: 'index.html', content: page('x') }] });
    assert.ok(again.isError);
    assert.match(again.text, /retired/);
    const get = await call(c, 'get_artefact', { slug: 'new-page' });
    assert.match(get.text, /was deleted/);
    await c.close();
  });

  test('accepts only pages and Markdown documents', async () => {
    const h = { authorization: 'Bearer alice-token', 'content-type': 'application/json' };
    const r = await fetch(`${base}/api/submissions`, { method: 'POST', headers: h, body: JSON.stringify({ slug: 'a-workflow', kind: 'n8n', meta, files: [{ path: 'workflow.json', content: '{}' }] }) });
    assert.equal(r.status, 400);
    assert.match(await r.text(), /kind must be one of html, md/);
  });

  test('REST mirror: submit, poll, get', async () => {
    const h = { authorization: 'Bearer alice-token', 'content-type': 'application/json' };
    const r = await fetch(`${base}/api/submissions`, { method: 'POST', headers: h, body: JSON.stringify({ slug: 'notes', kind: 'md', meta, files: [{ path: 'index.md', content: '# Notes\n' }] }) });
    assert.equal(r.status, 202);
    const { id } = await r.json();
    let s: { status: string } = { status: 'queued' };
    for (let i = 0; i < 100 && ['queued', 'checking', 'reviewing', 'committing'].includes(s.status); i++) {
      await new Promise((ok) => setTimeout(ok, 50));
      s = await (await fetch(`${base}/api/submissions/${id}`, { headers: h })).json();
    }
    assert.equal(s.status, 'committed', JSON.stringify(s));
    const a = await (await fetch(`${base}/api/artefacts/notes`, { headers: h })).json();
    assert.equal(a.meta.submitted_by, 'alice');
    assert.deepEqual(a.files.map((f: { path: string }) => f.path), ['index.md']);
    assert.equal(a.url, 'https://artefacts.test/a/notes/');
  });

  test('previews without committing, at an unguessable URL', async () => {
    const c = await mcp();
    const before = fj.commits.length;
    const p = (await call(c, 'preview_artefact', { slug: 'draft', kind: 'html', meta, files: [{ path: 'index.html', content: page('draft WARNME') }, { path: 'app.js', content: 'console.log(1)' }] })).json();
    assert.equal(p.status, 'ready', JSON.stringify(p));
    const m = /^https:\/\/artefacts\.test\/preview\/([a-f0-9]{32})\/$/.exec(p.url);
    assert.ok(m, p.url);
    assert.ok(Date.parse(p.expires_at) > Date.now() + 59 * 60_000);
    assert.match(p.message, /warnings/);
    assert.ok(p.findings.some((f: { message: string }) => f.message === 'looks risky'));
    assert.equal(fj.commits.length, before);
    assert.match(readFileSync(join(previewDir, m[1], 'index.html'), 'utf8'), /draft/);
    assert.ok(existsSync(join(previewDir, m[1], 'app.js')));
    assert.equal(JSON.parse(readFileSync(join(previewDir, m[1], 'artefact.json'), 'utf8')).submitted_by, 'alice');
    assert.ok(!readdirSync(previewDir).some((n) => n.startsWith('.tmp-')));
    await c.close();
  });

  test('refuses a preview that validate.sh rejects', async () => {
    const c = await mcp();
    const count = readdirSync(previewDir).length;
    const p = (await call(c, 'preview_artefact', { slug: 'cdn-draft', kind: 'html', meta, files: [{ path: 'index.html', content: page('<script src="https://cdn.example.com/x.js"></script>') }] })).json();
    assert.equal(p.status, 'rejected');
    assert.equal(p.url, null);
    assert.ok(p.findings.some((f: { source: string; severity: string }) => f.source === 'validate' && f.severity === 'error'));
    assert.equal(readdirSync(previewDir).length, count);
    await c.close();
  });

  test('REST previews need a token, cap open previews, and expire', async () => {
    const body = JSON.stringify({ slug: 'rest-draft', kind: 'md', meta, files: [{ path: 'index.md', content: '# Draft\n' }] });
    assert.equal((await fetch(`${base}/api/previews`, { method: 'POST', body })).status, 401);
    const h = { authorization: 'Bearer alice-token', 'content-type': 'application/json' };
    const ok = await fetch(`${base}/api/previews`, { method: 'POST', headers: h, body });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).status, 'ready');
    // One from the earlier test, one here: a third fits, a fourth is over maxPreviews (3).
    assert.equal((await fetch(`${base}/api/previews`, { method: 'POST', headers: h, body })).status, 200);
    const full = await fetch(`${base}/api/previews`, { method: 'POST', headers: h, body });
    assert.equal(full.status, 429);
    assert.match((await full.json()).error, /too many previews/);

    const tokens = readdirSync(previewDir);
    const old = new Date(Date.now() - 61 * 60_000);
    utimesSync(join(previewDir, tokens[0]), old, old);
    assert.equal(await service.sweepPreviews(), 1);
    assert.deepEqual(readdirSync(previewDir).sort(), tokens.slice(1).sort());
    assert.equal(await service.sweepPreviews(Date.now() + 61 * 60_000), tokens.length - 1);
    assert.deepEqual(readdirSync(previewDir), []);
  });

  test('records repo_uri, and refuses anything but a plain web URL', async () => {
    const c = await mcp();
    const files = [{ path: 'index.html', content: page('sourced') }];
    const repo_uri = 'https://github.com/example/sourced';
    const done = await settle(c, (await call(c, 'submit_artefact', { slug: 'sourced', kind: 'html', meta: { ...meta, repo_uri }, files })).json().id);
    assert.equal(done.status, 'committed', JSON.stringify(done));
    assert.equal(JSON.parse(fj.files.get('artefacts/sourced/artefact.json')!.toString()).repo_uri, repo_uri);
    await c.close();
    for (const bad of ['javascript:alert(1)', 'git@github.com:example/sourced.git', 'https://user:token@example.com/x', 'https://example.com/a b', '', 7]) {
      assert.throws(
        () => parseBundle({ slug: 'sourced-bad', kind: 'html', meta: { ...meta, repo_uri: bad as string }, files }, { maxBytes: 1000, maxFiles: 5 }),
        /repo_uri must be an http\(s\) URL/,
        String(bad),
      );
    }
  });

  test('records hide_library_button only when it is true, and refuses other values', async () => {
    const c = await mcp();
    const files = [{ path: 'index.html', content: page('kiosk') }];
    const done = await settle(c, (await call(c, 'submit_artefact', { slug: 'kiosk', kind: 'html', meta: { ...meta, hide_library_button: true }, files })).json().id);
    assert.equal(done.status, 'committed', JSON.stringify(done));
    assert.equal(JSON.parse(fj.files.get('artefacts/kiosk/artefact.json')!.toString()).hide_library_button, true);
    const off = await settle(c, (await call(c, 'submit_artefact', { slug: 'kiosk-off', kind: 'html', meta: { ...meta, hide_library_button: false }, files })).json().id);
    assert.equal(off.status, 'committed', JSON.stringify(off));
    assert.ok(!('hide_library_button' in JSON.parse(fj.files.get('artefacts/kiosk-off/artefact.json')!.toString())));
    const h = { authorization: 'Bearer alice-token', 'content-type': 'application/json' };
    const bad = await fetch(`${base}/api/submissions`, { method: 'POST', headers: h, body: JSON.stringify({ slug: 'kiosk-bad', kind: 'html', meta: { ...meta, hide_library_button: 'yes' }, files }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /hide_library_button must be true or false/);
    await c.close();
  });
});
