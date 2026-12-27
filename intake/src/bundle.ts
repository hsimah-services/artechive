// A submission's files: checked for shape and safety before anything runs,
// then written to a scratch folder laid out like voyagr for validate.sh.

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const KINDS = ['html', 'md'] as const;
export type Kind = (typeof KINDS)[number];

export const ENTRY: Record<Kind, string> = { html: 'index.html', md: 'index.md' };

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const TEXT_EXT = /\.(html?|css|m?js|md|json|txt|svg|csv|xml|tsv)$/i;

export interface InFile {
  path: string;
  content: string;
  encoding?: 'utf8' | 'base64';
}

export interface Meta {
  title: string;
  description: string;
  tags?: string[];
  made_with?: string;
  prompt?: string;
  /** true to leave out artechive's library button on this artefact's page. */
  hide_library_button?: boolean;
  /** Makes this artefact a template. validate.sh checks the shape. */
  template?: TemplateNotes;
  /** Slug of the template this artefact is made from. */
  from_template?: string;
}

/** What a template tells the agents that use it. */
export interface TemplateNotes {
  /** What to use it for. */
  use_for: string;
  /** The files to fill in, each with a note on what goes in it. Every other file is the same in each artefact made from it. */
  files: Record<string, string>;
}

export interface BundleFile {
  path: string;
  data: Buffer;
  text: boolean;
}

export interface Bundle {
  slug: string;
  kind: Kind;
  meta: Meta;
  files: BundleFile[];
  bytes: number;
  /** Paths the service copied from the template in meta.from_template. Never set from what the caller sent. */
  templatePaths?: ReadonlySet<string>;
}

export class BundleError extends Error {}

export function isText(path: string): boolean {
  return TEXT_EXT.test(path);
}

/** Decodes and checks the files. Throws BundleError with every problem found. */
export function parseBundle(
  input: { slug: string; kind: string; meta: Meta; files: InFile[] },
  limits: { maxBytes: number; maxFiles: number },
): Bundle {
  const problems: string[] = [];
  const { slug, kind, meta, files } = input;

  if (!SLUG_RE.test(slug) || slug.length > 60) problems.push(`slug "${slug}" must be lowercase kebab-case, at most 60 characters`);
  if (!(KINDS as readonly string[]).includes(kind)) problems.push(`kind must be one of ${KINDS.join(', ')}`);
  if (!meta || typeof meta.title !== 'string' || !meta.title.trim()) problems.push('meta.title is required');
  if (!meta || typeof meta.description !== 'string' || !meta.description.trim()) problems.push('meta.description is required');
  if (meta && meta.hide_library_button !== undefined && typeof meta.hide_library_button !== 'boolean') problems.push('meta.hide_library_button must be true or false');
  if (!Array.isArray(files) || files.length === 0) problems.push('files must not be empty');
  if (files.length > limits.maxFiles) problems.push(`at most ${limits.maxFiles} files`);

  const out: BundleFile[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const f of files ?? []) {
    const p = f.path;
    const segments = typeof p === 'string' ? p.split('/') : [];
    if (segments.length === 0 || segments.length > 8 || !segments.every((s) => SEGMENT_RE.test(s))) {
      problems.push(`bad path "${p}": use relative paths of letters, digits, . _ -; no leading dots, no ..`);
      continue;
    }
    if (seen.has(p.toLowerCase())) {
      problems.push(`duplicate path "${p}"`);
      continue;
    }
    seen.add(p.toLowerCase());
    if (p === 'artefact.json') {
      problems.push('artefact.json is written by the service from meta; leave it out of files');
      continue;
    }
    const enc = f.encoding ?? 'utf8';
    if (enc !== 'utf8' && enc !== 'base64') {
      problems.push(`${p}: encoding must be utf8 or base64`);
      continue;
    }
    if (typeof f.content !== 'string') {
      problems.push(`${p}: content must be a string`);
      continue;
    }
    const data = Buffer.from(f.content, enc);
    bytes += data.length;
    out.push({ path: p, data, text: isText(p) });
  }

  if ((KINDS as readonly string[]).includes(kind)) {
    const entry = ENTRY[kind as Kind];
    if (!seen.has(entry)) problems.push(`a ${kind} artefact needs ${entry}`);
    for (const other of Object.values(ENTRY)) {
      if (other !== entry && seen.has(other)) problems.push(`a ${kind} artefact must not also have ${other}`);
    }
  }
  if (bytes > limits.maxBytes) problems.push(`files total ${bytes} bytes; the limit is ${limits.maxBytes}`);

  if (problems.length) throw new BundleError(problems.join('\n'));
  return { slug, kind: kind as Kind, meta, files: out, bytes };
}

/** artefact.json as the service writes it. */
export function artefactJson(meta: Meta, created: string, submittedBy: string): string {
  const doc: Record<string, unknown> = {
    title: meta.title.trim(),
    description: meta.description.trim(),
    created,
  };
  if (meta.tags?.length) doc.tags = meta.tags;
  if (meta.made_with) doc.made_with = meta.made_with;
  if (meta.prompt) doc.prompt = meta.prompt;
  if (meta.hide_library_button === true) doc.hide_library_button = true;
  if (meta.template != null) doc.template = meta.template;
  if (meta.from_template != null) doc.from_template = meta.from_template;
  doc.submitted_by = submittedBy;
  return JSON.stringify(doc, null, 2) + '\n';
}

/** Writes the bundle to <tmp>/artefacts/<slug>/ plus retired.json; returns the scratch root. */
export async function stage(bundle: Bundle, artefactJsonText: string, retiredJson: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'intake-'));
  const dir = join(root, 'artefacts', bundle.slug);
  await mkdir(dir, { recursive: true });
  for (const f of bundle.files) {
    const target = join(dir, f.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, f.data);
  }
  await writeFile(join(dir, 'artefact.json'), artefactJsonText);
  await writeFile(join(root, 'retired.json'), retiredJson);
  return root;
}

export async function unstage(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}
