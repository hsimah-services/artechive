// The intake service: what each MCP tool and REST route does. Submissions run
// one at a time through validate → lint → review → commit; deletes join the
// same queue so commits to voyagr never race each other.

import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  artefactJson,
  BundleError,
  isText,
  parseBundle,
  SLUG_RE,
  stage,
  unstage,
  type Bundle,
  type InFile,
  type Meta,
  type TemplateNotes,
} from './bundle.ts';
import type { Config } from './config.ts';
import type { Action, Store, Submission } from './db.ts';
import { verdictOf, type Finding } from './findings.ts';
import { ForgejoError, type FileChange, type Forgejo, type TreeFile } from './forgejo.ts';
import { deleteMessage, submitMessage } from './message.ts';
import { runValidate } from './validate.ts';

export interface Caller {
  login: string;
  name: string;
  email: string;
}

/** A check after validate.sh (lint, model review). Errors reject; warnings block unless forced. */
export interface Check {
  name: 'lint' | 'review';
  /** prior: what validate and earlier checks found, for context. */
  run(input: { bundle: Bundle; dir: string; prior: Finding[] }): Promise<CheckResult>;
}

export interface CheckResult {
  findings: Finding[];
  /** Short result for the commit message, e.g. "pass" or "warn (2)". Defaults from findings. */
  summary?: string;
  model?: string | null;
}

export interface SubmitArgs {
  slug: string;
  kind: string;
  meta: Meta;
  files: InFile[];
  /** Must be true to replace an artefact that already exists. */
  clobber_slug?: boolean;
  force?: { reason: string };
}

export class UserError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface Retired {
  slug: string;
  deleted: string;
  by: string;
  reason: string;
}

export type PreviewArgs = Pick<SubmitArgs, 'slug' | 'kind' | 'meta' | 'files'>;

export interface PreviewResult {
  status: 'ready' | 'rejected';
  slug: string;
  /** Where the preview is served, while it lasts. */
  url: string | null;
  expires_at: string | null;
  findings: Finding[];
  message: string;
}

/** A published template, read from the artefacts repo. */
interface Template {
  /** Paths each artefact made from it fills in. */
  slots: string[];
  /** Files copied unchanged into each of them. */
  fixed: TreeFile[];
}

const MAX_QUEUE = 20;
/** Preview folders are named by an unguessable token; nginx serves only names of this shape. */
const PREVIEW_TOKEN_RE = /^[a-f0-9]{32}$/;

export class IntakeService {
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private readonly cfg: Config;
  private readonly forgejo: Forgejo;
  private readonly store: Store;
  private readonly checks: Check[];

  constructor(cfg: Config, forgejo: Forgejo, store: Store, checks: Check[] = []) {
    this.cfg = cfg;
    this.forgejo = forgejo;
    this.store = store;
    this.checks = checks;
  }

  /** Runs jobs one at a time, in order. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    if (this.pending >= MAX_QUEUE) throw new UserError('the intake queue is full; try again in a few minutes', 503);
    this.pending++;
    const p = this.chain.then(job).finally(() => this.pending--);
    this.chain = p.catch(() => {});
    return p;
  }

  get publicUrl(): string {
    return this.cfg.publicUrl;
  }

  /** The rules, naming this instance instead of the example one the file has in git. */
  async rules(): Promise<string> {
    const text = await readFile(this.cfg.rulesPath, 'utf8');
    return text
      .replaceAll('https://artefacts.example.com', () => this.cfg.publicUrl)
      .replaceAll('example-org/voyagr', () => this.cfg.voyagrRepo);
  }

  // ---- submit -------------------------------------------------------------

  /** The files as they would be committed: what the caller sent, plus the rest of the template if there is one. */
  private async bundle(args: PreviewArgs): Promise<Bundle> {
    const copied = await this.templateFiles(args);
    try {
      const bundle = parseBundle(
        { ...args, files: copied.length ? [...copied, ...args.files] : args.files },
        { maxBytes: this.cfg.maxBundleBytes, maxFiles: this.cfg.maxFiles },
      );
      if (copied.length) bundle.templatePaths = new Set(copied.map((f) => f.path));
      return bundle;
    } catch (e) {
      if (e instanceof BundleError) throw new UserError(e.message);
      throw e;
    }
  }

  /** The files to copy from meta.from_template, after checking that the caller sent only what the template leaves open. */
  private async templateFiles({ slug, meta, files }: PreviewArgs): Promise<InFile[]> {
    const from: unknown = meta?.from_template;
    if (from == null || !Array.isArray(files)) return [];
    if (typeof from !== 'string' || !SLUG_RE.test(from)) throw new UserError('meta.from_template must be the slug of a template; list_templates shows them');
    if (from === slug) throw new UserError(`"${slug}" can't be made from itself; to change the template, leave out from_template and send every file`);
    const template = await this.template(from);
    if (!template) throw new UserError(`"${from}" is not a template. list_templates shows the ones there are; to send a page of your own, leave out from_template and send every file.`);

    const sent = new Set(files.map((f) => String(f?.path).toLowerCase()));
    const clash = template.fixed.filter((f) => sent.has(f.path.toLowerCase())).map((f) => f.path);
    if (clash.length) {
      throw new UserError(
        `leave out ${clash.join(', ')}: the service copies the "${from}" template's own files. Fill in ${template.slots.join(', ')}. ` +
          'If the page needs a different layout, leave out from_template and send every file.',
      );
    }
    if (!template.slots.some((p) => sent.has(p.toLowerCase()))) {
      throw new UserError(`send at least one of the files the "${from}" template leaves open: ${template.slots.join(', ')}`);
    }
    return Promise.all(
      template.fixed.map(async (f) => ({ path: f.path, content: (await this.forgejo.readBlob(f.sha)).toString('base64'), encoding: 'base64' as const })),
    );
  }

  /** The template with this slug, or null if there is no such artefact or it isn't one. */
  private async template(slug: string): Promise<Template | null> {
    const manifest = await this.forgejo.readFile(`artefacts/${slug}/artefact.json`);
    if (!manifest) return null;
    const notes = (JSON.parse(manifest.content.toString('utf8')) as Partial<Meta>).template;
    if (!notes) return null;
    const slots = Object.keys(notes.files);
    const files = (await this.forgejo.listFolder(`artefacts/${slug}`)) ?? [];
    return { slots, fixed: files.filter((f) => f.path !== 'artefact.json' && !slots.includes(f.path)) };
  }

  /** Checks the request, queues it, and returns at once. Poll getSubmission for the outcome. */
  async submit(caller: Caller, args: SubmitArgs): Promise<Submission> {
    const bundle = await this.bundle(args);
    if (args.force && (typeof args.force.reason !== 'string' || args.force.reason.trim().length < 10)) {
      throw new UserError('force.reason must explain, in a sentence, why the user wants to override the warnings');
    }

    const retired = await this.retired();
    if (retired.list.some((r) => r.slug === bundle.slug)) {
      throw new UserError(`slug "${bundle.slug}" was deleted and retired; it can't be reused. Pick another slug.`);
    }
    const existing = await this.forgejo.listFolder(`artefacts/${bundle.slug}`);
    if (existing && !args.clobber_slug) {
      throw new UserError(`"${bundle.slug}" already exists. To replace it, submit again with clobber_slug: true (send every file; the folder is replaced as a whole).`, 409);
    }
    if (!existing && args.clobber_slug) throw new UserError(`"${bundle.slug}" doesn't exist, so there is nothing to replace; leave out clobber_slug.`, 404);

    const action: Action = existing ? 'clobber' : 'add';
    const sub = this.store.create({
      id: newId(),
      submitted_by: caller.login,
      action,
      slug: bundle.slug,
      kind: bundle.kind,
      status: 'queued',
      forced_reason: args.force?.reason.trim() ?? null,
    });
    this.enqueue(() => this.process(sub.id, caller, bundle, action, args.force?.reason.trim() ?? null)).catch((e) =>
      console.error(`submission ${sub.id}:`, e),
    );
    return sub;
  }

  private async process(id: string, caller: Caller, bundle: Bundle, action: 'add' | 'clobber', forceReason: string | null) {
    let root: string | null = null;
    try {
      this.store.update(id, { status: 'checking' });
      const created = action === 'clobber' ? await this.existingCreated(bundle.slug) : today();
      const meta = artefactJson(bundle.meta, created, caller.login);
      const retired = await this.retired();
      root = await stage(bundle, meta, retired.text);
      const dir = join(root, 'artefacts', bundle.slug);

      const v = await runValidate(this.cfg.scriptsDir, root, bundle.slug);
      const findings: Finding[] = [...v.findings];
      const summaries: Record<string, string> = { lint: 'not run', review: 'not run' };
      let model: string | null = null;

      // Validate errors are final: no point asking the reviewer about a broken artefact.
      if (!findings.some((f) => f.severity === 'error')) {
        for (const check of this.checks) {
          if (check.name === 'review') this.store.update(id, { status: 'reviewing', findings });
          const r = await check.run({ bundle, dir, prior: [...findings] });
          findings.push(...r.findings);
          summaries[check.name] = r.summary ?? verdictOf(r.findings);
          if (r.model) model = r.model;
          if (r.findings.some((f) => f.severity === 'error')) break;
        }
      }

      const verdict = verdictOf(findings);
      this.store.update(id, { verdict, findings, review_model: model });
      if (verdict === 'reject') {
        this.store.update(id, { status: 'rejected', message: 'Rejected: fix the errors and submit again. Errors cannot be forced.' });
        return;
      }
      if (verdict === 'warn' && !forceReason) {
        this.store.update(id, {
          status: 'blocked',
          message:
            'Blocked by warnings. Fix them and submit again, or, only if the user insists after seeing them, submit again with force: {reason} explaining why.',
        });
        return;
      }

      this.store.update(id, { status: 'committing' });
      const changes = await this.changesFor(bundle, meta);
      if (changes.length === 0) {
        this.store.update(id, { status: 'unchanged', message: `Nothing to commit: the submission matches what is already published at ${this.url(bundle.slug)}.` });
        return;
      }
      const forced = verdict === 'warn' && forceReason ? { by: caller.login, reason: forceReason } : null;
      const message = submitMessage({
        action,
        slug: bundle.slug,
        title: bundle.meta.title.trim(),
        description: bundle.meta.description.trim(),
        submissionId: id,
        submittedBy: caller.login,
        validate: v.ok ? `pass (${v.summary})` : `fail (${v.summary})`,
        lint: summaries.lint,
        review: summaries.review,
        reviewModel: model,
        verdict,
        forced,
        findings,
      });
      const c = await this.forgejo.commit(message, changes, this.author(caller), this.bot());
      this.store.update(id, {
        status: 'committed',
        commit_sha: c.sha,
        commit_url: c.url,
        message: `Committed${forced ? ' (warnings forced)' : ''}. Live at ${this.url(bundle.slug)} within about 5 minutes.`,
      });
    } catch (e) {
      console.error(`submission ${id} failed:`, e);
      this.store.update(id, { status: 'error', message: errorText(e) });
    } finally {
      if (root) await unstage(root);
    }
  }

  /** File operations that turn the published folder into the submitted one. */
  private async changesFor(bundle: Bundle, meta: string): Promise<FileChange[]> {
    const base = `artefacts/${bundle.slug}`;
    const old = new Map((await this.forgejo.listFolder(base))?.map((f) => [f.path, f.sha]) ?? []);
    const files = [...bundle.files.map((f) => ({ path: f.path, data: f.data })), { path: 'artefact.json', data: Buffer.from(meta) }];
    const changes: FileChange[] = [];
    for (const f of files) {
      const sha = old.get(f.path);
      old.delete(f.path);
      if (sha === blobSha(f.data)) continue;
      changes.push({ operation: sha ? 'update' : 'create', path: `${base}/${f.path}`, content: f.data.toString('base64'), sha });
    }
    for (const [path, sha] of old) changes.push({ operation: 'delete', path: `${base}/${path}`, sha });
    return changes;
  }

  private async existingCreated(slug: string): Promise<string> {
    const f = await this.forgejo.readFile(`artefacts/${slug}/artefact.json`);
    try {
      const created = JSON.parse(f?.content.toString('utf8') ?? '{}').created;
      if (typeof created === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(created)) return created;
    } catch {
      // fall through
    }
    return today();
  }

  // ---- preview -------------------------------------------------------------

  /**
   * Runs validate.sh and lint on a bundle and, if validate.sh finds no errors,
   * serves it at an unguessable URL for previewTtlMinutes. Nothing is committed
   * and the model review isn't run: a preview is a private, short-lived look under
   * the real CSP and nginx config, and the review still runs on submit.
   */
  async preview(caller: Caller, args: PreviewArgs): Promise<PreviewResult> {
    const dirRoot = this.cfg.previewDir;
    if (!dirRoot) throw new UserError('previews are not set up on this server', 501);
    const bundle = await this.bundle(args);
    await this.sweepPreviews();
    if ((await this.previewTokens()).length >= this.cfg.maxPreviews) {
      throw new UserError(`too many previews are open (limit ${this.cfg.maxPreviews}); try again once some expire`, 429);
    }

    const retired = await this.retired();
    let root: string | null = null;
    try {
      root = await stage(bundle, artefactJson(bundle.meta, today(), caller.login), retired.text);
      const dir = join(root, 'artefacts', bundle.slug);
      const v = await runValidate(this.cfg.scriptsDir, root, bundle.slug);
      const findings: Finding[] = [...v.findings];
      const rejected = (message: string): PreviewResult => ({ status: 'rejected', slug: bundle.slug, url: null, expires_at: null, findings, message });
      if (findings.some((f) => f.severity === 'error')) {
        return rejected('validate.sh found errors, so there is no preview. Fix them and try again.');
      }
      for (const check of this.checks) {
        if (check.name !== 'lint') continue;
        findings.push(...(await check.run({ bundle, dir, prior: [...findings] })).findings);
      }

      const token = randomBytes(16).toString('hex');
      await mkdir(dirRoot, { recursive: true });
      // Copy under a name nginx won't serve, then rename into place in one step.
      const tmp = join(dirRoot, `.tmp-${token}`);
      await cp(dir, tmp, { recursive: true });
      await rename(tmp, join(dirRoot, token));
      const expires = new Date(Date.now() + this.cfg.previewTtlMinutes * 60_000);
      const verdict = verdictOf(findings);
      return {
        status: 'ready',
        slug: bundle.slug,
        url: `${this.cfg.publicUrl}/preview/${token}/`,
        expires_at: expires.toISOString(),
        findings,
        message:
          `Preview ready for ${this.cfg.previewTtlMinutes} minutes. Only people with the URL can open it; it isn't listed or committed. ` +
          (verdict === 'pass'
            ? 'Validate and lint pass; submit_artefact adds the model review.'
            : verdict === 'warn'
              ? 'Lint has warnings: submit_artefact would be blocked until they are fixed or forced.'
              : 'Lint has errors: submit_artefact would reject it until they are fixed.'),
      };
    } finally {
      if (root) await unstage(root);
    }
  }

  private async previewTokens(): Promise<string[]> {
    try {
      return (await readdir(this.cfg.previewDir)).filter((n) => PREVIEW_TOKEN_RE.test(n));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** Removes previews (and half-written copies) older than the preview lifetime. */
  async sweepPreviews(now = Date.now()): Promise<number> {
    if (!this.cfg.previewDir) return 0;
    let names: string[];
    try {
      names = await readdir(this.cfg.previewDir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw e;
    }
    let removed = 0;
    for (const name of names) {
      if (!PREVIEW_TOKEN_RE.test(name) && !/^\.tmp-[a-f0-9]{32}$/.test(name)) continue;
      const path = join(this.cfg.previewDir, name);
      try {
        // The folder's own mtime is set when the copy creates it and doesn't change afterwards.
        if (now - (await stat(path)).mtimeMs < this.cfg.previewTtlMinutes * 60_000) continue;
        await rm(path, { recursive: true, force: true });
        removed++;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    return removed;
  }

  getSubmission(id: string): Submission {
    const s = this.store.get(id);
    if (!s) throw new UserError(`no submission ${id} (history is kept for ${this.cfg.retentionDays} days)`, 404);
    return s;
  }

  // ---- delete -------------------------------------------------------------

  async delete(caller: Caller, slug: string, reason: string): Promise<Submission> {
    if (typeof reason !== 'string' || reason.trim().length < 5) throw new UserError('a reason is required');
    if (typeof slug !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new UserError('bad slug');
    const sub = this.store.create({
      id: newId(),
      submitted_by: caller.login,
      action: 'delete',
      slug,
      kind: null,
      status: 'queued',
      forced_reason: null,
    });
    await this.enqueue(async () => {
      try {
        this.store.update(sub.id, { status: 'committing' });
        const files = await this.forgejo.listFolder(`artefacts/${slug}`);
        if (!files) {
          this.store.update(sub.id, { status: 'rejected', message: `no artefact "${slug}"` });
          return;
        }
        const retired = await this.retired();
        const entry: Retired = { slug, deleted: today(), by: caller.login, reason: reason.trim() };
        const list = [...retired.list.filter((r) => r.slug !== slug), entry];
        const changes: FileChange[] = files.map((f) => ({ operation: 'delete', path: `artefacts/${slug}/${f.path}`, sha: f.sha }));
        changes.push({
          operation: retired.sha ? 'update' : 'create',
          path: 'retired.json',
          content: Buffer.from(JSON.stringify(list, null, 2) + '\n').toString('base64'),
          sha: retired.sha ?? undefined,
        });
        const msg = deleteMessage({ slug, reason: reason.trim(), by: caller.login, submissionId: sub.id });
        const c = await this.forgejo.commit(msg, changes, this.author(caller), this.bot());
        this.store.update(sub.id, {
          status: 'committed',
          commit_sha: c.sha,
          commit_url: c.url,
          message: `Deleted. ${this.url(slug)} will answer "removed" within about 5 minutes. Undo with a git revert of ${c.sha.slice(0, 12)}.`,
        });
      } catch (e) {
        console.error(`delete ${sub.id} failed:`, e);
        this.store.update(sub.id, { status: 'error', message: errorText(e) });
      }
    });
    return this.store.get(sub.id)!;
  }

  // ---- read ---------------------------------------------------------------

  private async catalog(): Promise<Array<Record<string, unknown>>> {
    const res = await fetch(this.cfg.catalogUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`catalog: ${res.status}`);
    return (await res.json()) as Array<Record<string, unknown>>;
  }

  async list(query?: string, kind?: string): Promise<unknown[]> {
    const q = query?.toLowerCase().trim();
    return (await this.catalog())
      .filter((a) => !kind || a.kind === kind)
      .filter((a) => !q || JSON.stringify([a.slug, a.title, a.description, a.tags, a.from_template]).toLowerCase().includes(q))
      .map((a) => ({ ...a, url: this.url(String(a.slug)) }));
  }

  /** Published templates, with everything an agent needs to use one without fetching it. */
  async listTemplates(): Promise<unknown[]> {
    return (await this.catalog()).flatMap((a) => {
      const notes = a.template as TemplateNotes | undefined;
      if (!notes) return [];
      return [{ slug: a.slug, title: a.title, kind: a.kind, use_for: notes.use_for, files: notes.files, tags: a.tags, url: this.url(String(a.slug)) }];
    });
  }

  async get(slug: string, includeVendor = false): Promise<unknown> {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new UserError('bad slug');
    const files = await this.forgejo.listFolder(`artefacts/${slug}`);
    if (!files) {
      const r = (await this.retired()).list.find((x) => x.slug === slug);
      if (r) throw new UserError(`"${slug}" was deleted on ${r.deleted} by ${r.by}: ${r.reason}`, 410);
      throw new UserError(`no artefact "${slug}"`, 404);
    }
    let budget = 1024 * 1024;
    const manifest = files.find((f) => f.path === 'artefact.json');
    const meta = manifest ? (JSON.parse((await this.forgejo.readBlob(manifest.sha)).toString('utf8')) as Partial<Meta>) : null;
    const from = meta?.from_template;
    const copied = new Set((from ? await this.template(from) : null)?.fixed.map((f) => f.path));
    const out: Array<{ path: string; size: number; encoding?: string; content?: string; omitted?: string }> = [];
    for (const f of files.sort((a, b) => a.path.localeCompare(b.path))) {
      if (f === manifest) continue;
      if (copied.has(f.path)) {
        out.push({ path: f.path, size: f.size, omitted: `comes from the "${from}" template; leave it out when you resubmit` });
        continue;
      }
      if (f.path.startsWith('vendor/') && !includeVendor) {
        out.push({ path: f.path, size: f.size, omitted: 'vendor file; pass include_vendor to fetch' });
        continue;
      }
      if (f.size > budget) {
        out.push({ path: f.path, size: f.size, omitted: 'over the 1 MB response budget' });
        continue;
      }
      const data = await this.forgejo.readBlob(f.sha);
      budget -= data.length;
      const text = isText(f.path);
      out.push({ path: f.path, size: f.size, encoding: text ? 'utf8' : 'base64', content: data.toString(text ? 'utf8' : 'base64') });
    }
    return { slug, url: this.url(slug), meta, files: out };
  }

  // ---- helpers ------------------------------------------------------------

  private async retired(): Promise<{ list: Retired[]; text: string; sha: string | null }> {
    const f = await this.forgejo.readFile('retired.json');
    if (!f) return { list: [], text: '[]\n', sha: null };
    const text = f.content.toString('utf8');
    return { list: JSON.parse(text) as Retired[], text, sha: f.sha };
  }

  private url(slug: string): string {
    return `${this.cfg.publicUrl}/a/${slug}/`;
  }

  private author(c: Caller) {
    return { name: c.name, email: c.email || `${c.login}@noreply.${new URL(this.cfg.forgejoUrl).hostname}` };
  }

  private bot() {
    return { name: this.cfg.botName, email: this.cfg.botEmail };
  }
}

/** git's blob id, to skip files whose content hasn't changed. */
export function blobSha(data: Buffer): string {
  return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

function newId(): string {
  return `sub_${randomBytes(6).toString('hex')}`;
}

/** YYYY-MM-DD in the container's TZ. */
export function today(): string {
  return new Date().toLocaleDateString('en-CA');
}

function errorText(e: unknown): string {
  if (e instanceof ForgejoError && e.status === 409) return 'voyagr changed while committing; submit again';
  return e instanceof Error ? e.message : String(e);
}
