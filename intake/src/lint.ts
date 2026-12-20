// Deterministic lint: HTML validity (html-validate), JavaScript rules over the
// AST (acorn), CSS and Markdown checks. Every rule's level comes from
// policy.json, so a rule can be made an error, a warning or switched off
// without touching code.

import { readFile } from 'node:fs/promises';
import { parse, type Node } from 'acorn';
import { simple as walk } from 'acorn-walk';
import { HtmlValidate, StaticConfigLoader, type ConfigData } from 'html-validate';
import type { Bundle } from './bundle.ts';
import type { Finding } from './findings.ts';
import type { Check } from './service.ts';

export type Level = 'error' | 'warn' | 'off';
export interface Policy {
  rules: Record<string, Level>;
  htmlValidate: ConfigData;
  n8n?: { allowedHosts?: string[]; sensitiveCredentials?: string[] };
}

/** Most findings reported per rule per file; the rest are summarised. */
const PER_RULE_CAP = 3;

const ABSOLUTE_URL = /^\s*(?:https?:|wss?:|ftp:)?\/\//i;

export async function loadPolicy(path: string): Promise<Policy> {
  const p = JSON.parse(await readFile(path, 'utf8')) as Policy;
  for (const [rule, level] of Object.entries(p.rules)) {
    if (!['error', 'warn', 'off'].includes(level)) throw new Error(`policy: ${rule} must be error, warn or off`);
  }
  return p;
}

export function lintCheck(policy: Policy): Check {
  const html = new HtmlValidate(new StaticConfigLoader({ ...policy.htmlValidate, root: true }));
  return {
    name: 'lint',
    async run({ bundle }) {
      const findings = await lintBundle(bundle, policy, html);
      const errors = findings.filter((f) => f.severity === 'error').length;
      const warns = findings.length - errors;
      const summary = errors ? `reject (${errors} error(s), ${warns} warning(s))` : warns ? `warn (${warns})` : 'pass';
      return { findings, summary };
    },
  };
}

class Reporter {
  readonly findings: Finding[] = [];
  private counts = new Map<string, number>();
  private readonly policy: Policy;
  constructor(policy: Policy) {
    this.policy = policy;
  }

  level(rule: string): Level {
    return this.policy.rules[rule] ?? 'warn';
  }

  add(rule: string, file: string, line: number | undefined, message: string) {
    const level = this.policy.rules[rule] ?? 'warn';
    if (level === 'off') return;
    const key = `${rule}\0${file}`;
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    if (n <= PER_RULE_CAP) this.findings.push({ source: 'lint', severity: level, rule, file, line, message });
  }

  finish(): Finding[] {
    for (const [key, n] of this.counts) {
      if (n <= PER_RULE_CAP) continue;
      const [rule, file] = key.split('\0');
      const level = this.policy.rules[rule] ?? 'warn';
      if (level !== 'off') this.findings.push({ source: 'lint', severity: level, rule, file, message: `${n - PER_RULE_CAP} more like this` });
    }
    return this.findings;
  }
}

export async function lintBundle(bundle: Bundle, policy: Policy, html?: HtmlValidate): Promise<Finding[]> {
  const r = new Reporter(policy);
  const validator = html ?? new HtmlValidate(new StaticConfigLoader({ ...policy.htmlValidate, root: true }));
  for (const f of bundle.files) {
    if (!f.text || f.path.startsWith('vendor/')) continue;
    const text = f.data.toString('utf8');
    if (/\.html?$/i.test(f.path)) await lintHtml(r, validator, f.path, text);
    else if (/\.m?js$/i.test(f.path)) lintJs(r, f.path, text, 1, /\.mjs$/i.test(f.path));
    else if (/\.css$/i.test(f.path)) lintCss(r, f.path, text, 1);
    else if (/\.md$/i.test(f.path)) lintMarkdown(r, f.path, text);
    if (f.path === 'workflow.json' && bundle.kind === 'n8n') lintN8n(r, policy, f.path, text);
  }
  return r.finish();
}

// ---- HTML -------------------------------------------------------------------

async function lintHtml(r: Reporter, validator: HtmlValidate, file: string, text: string) {
  if (r.level('html-valid') !== 'off') {
    const report = await validator.validateString(text, file);
    for (const res of report.results) {
      for (const m of res.messages) r.add('html-valid', file, m.line, `${m.message} (${m.ruleId})`);
    }
  }

  // Elements that load from another host.
  const loaders: Array<[RegExp, string]> = [
    [/<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi, 'script'],
    [/<link\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)/gi, 'link'],
    [/<(?:img|iframe|audio|video|source|track|embed|input)\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)/gi, 'media'],
    [/<object\b[^>]*\bdata\s*=\s*["']?([^"'\s>]+)/gi, 'object'],
    [/\bsrcset\s*=\s*["']([^"']+)/gi, 'srcset'],
  ];
  for (const [re, what] of loaders) {
    for (const m of text.matchAll(re)) {
      const urls = what === 'srcset' ? m[1].split(',').map((s) => s.trim().split(/\s+/)[0]) : [m[1]];
      if (what === 'link' && !/\brel\s*=\s*["']?(?:stylesheet|preload|modulepreload|icon|manifest|prefetch)/i.test(m[0])) continue;
      for (const u of urls) {
        if (ABSOLUTE_URL.test(u)) r.add('no-external-resource', file, lineAt(text, m.index), `<${what}> loads ${u} from another host; vendor it into the folder`);
      }
    }
  }
  for (const m of text.matchAll(/<form\b[^>]*\baction\s*=\s*["']?([^"'\s>]+)/gi)) {
    if (ABSOLUTE_URL.test(m[1])) r.add('no-remote-form', file, lineAt(text, m.index), `form posts to ${m[1]}`);
  }

  // Inline scripts and styles get the same rules as files.
  for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? '';
    const isModule = type === 'module';
    if (type && !isModule && !/javascript|ecmascript/.test(type)) continue; // JSON, templates, importmaps
    const start = m.index + m[0].indexOf('>') + 1;
    lintJs(r, file, m[2], lineAt(text, start), isModule);
  }
  for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    lintCss(r, file, m[1], lineAt(text, m.index + m[0].indexOf('>') + 1));
  }
  for (const m of text.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)) lintCss(r, file, m[1], lineAt(text, m.index));
  // Inline event handlers are JavaScript too.
  for (const m of text.matchAll(/\bon[a-z]+\s*=\s*"([^"]*)"/gi)) lintJs(r, file, m[1], lineAt(text, m.index), false, true);
}

// ---- JavaScript -------------------------------------------------------------

function lintJs(r: Reporter, file: string, code: string, firstLine: number, module: boolean, quiet = false) {
  let ast: Node;
  try {
    ast = parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', locations: true, allowHashBang: true });
  } catch (e) {
    try {
      ast = parse(code, { ecmaVersion: 'latest', sourceType: module ? 'script' : 'module', locations: true, allowHashBang: true });
    } catch {
      if (!quiet) {
        const loc = (e as { loc?: { line: number } }).loc;
        r.add('js-parse-error', file, loc ? firstLine + loc.line - 1 : firstLine, `JavaScript doesn't parse: ${(e as Error).message}`);
      }
      return;
    }
  }
  const line = (n: Node) => firstLine + (n.loc?.start.line ?? 1) - 1;
  const external = (n: Node | undefined): string | null => {
    if (!n) return null;
    const s = n.type === 'Literal' && typeof (n as { value?: unknown }).value === 'string' ? (n as unknown as { value: string }).value
      : n.type === 'TemplateLiteral' ? (n as unknown as { quasis: Array<{ value: { cooked: string } }> }).quasis[0]?.value.cooked ?? ''
      : null;
    return s !== null && ABSOLUTE_URL.test(s) ? s : null;
  };
  const name = (n: Node): string => {
    if (n.type === 'Identifier') return (n as unknown as { name: string }).name;
    if (n.type === 'MemberExpression') {
      const m = n as unknown as { object: Node; property: Node; computed: boolean };
      const prop = m.computed ? (m.property.type === 'Literal' ? String((m.property as unknown as { value: unknown }).value) : '?') : name(m.property);
      return `${name(m.object)}.${prop}`;
    }
    if (n.type === 'ThisExpression') return 'this';
    return '?';
  };
  const strip = (s: string) => s.replace(/^(?:window|globalThis|self)\./, '');

  walk(ast, {
    CallExpression(n) {
      const c = n as unknown as { callee: Node; arguments: Node[] };
      const callee = strip(name(c.callee));
      if (callee === 'eval') r.add('no-eval', file, line(n), 'eval() is blocked by the CSP and is not allowed');
      if ((callee === 'setTimeout' || callee === 'setInterval') && c.arguments[0] && (c.arguments[0].type === 'Literal' || c.arguments[0].type === 'TemplateLiteral')) {
        r.add('no-eval', file, line(n), `${callee} with a string runs it as code; pass a function`);
      }
      if (callee === 'Function') r.add('no-eval', file, line(n), 'Function() builds code from a string');
      if (/^document\.write(?:ln)?$/.test(callee)) r.add('no-document-write', file, line(n), `${callee}() is not allowed; build elements with the DOM`);
      const url =
        callee === 'fetch' || callee === 'importScripts' ? external(c.arguments[0])
        : /\.sendBeacon$/.test(callee) ? external(c.arguments[0])
        : /\.open$/.test(callee) && callee !== 'document.open' && c.arguments.length >= 2 ? external(c.arguments[1]) // XMLHttpRequest
        : null;
      if (url) r.add('no-external-network', file, line(n), `${callee}() contacts ${url}; artefacts may only use their own files`);
      if (/^(?:localStorage|sessionStorage)\.clear$/.test(callee)) r.add('no-storage-clear', file, line(n), `${callee}() wipes every artefact's saved data on this shared origin; remove only your own keys`);
      if (/serviceWorker\.register$/.test(callee)) r.add('no-service-worker', file, line(n), 'service workers would control every artefact on the shared origin');
    },
    NewExpression(n) {
      const c = n as unknown as { callee: Node; arguments: Node[] };
      const callee = strip(name(c.callee));
      if (callee === 'Function') r.add('no-eval', file, line(n), 'new Function() builds code from a string; the CSP blocks it');
      if (['WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'Request'].includes(callee)) {
        const url = external(c.arguments[0]);
        if (url) r.add('no-external-network', file, line(n), `new ${callee}() contacts ${url}; artefacts may only use their own files`);
      }
    },
    ImportExpression(n) {
      const url = external((n as unknown as { source: Node }).source);
      if (url) r.add('no-external-network', file, line(n), `import() loads ${url} from another host; vendor it`);
    },
    ImportDeclaration(n) {
      const url = external((n as unknown as { source: Node }).source);
      if (url) r.add('no-external-network', file, line(n), `import loads ${url} from another host; vendor it`);
    },
    MemberExpression(n) {
      const full = strip(name(n));
      if (full === 'document.cookie') r.add('no-cookies', file, line(n), 'cookies are shared by every artefact on this origin; use localStorage with your own key prefix');
      if (/^(?:localStorage|sessionStorage)\./.test(full)) r.add('no-local-storage', file, line(n), `${full.split('.')[0]} is not allowed by policy`);
      if (/^indexedDB\./.test(full)) r.add('no-indexeddb', file, line(n), 'indexedDB is not allowed by policy');
      if (/^navigator\.serviceWorker$/.test(full)) r.add('no-service-worker', file, line(n), 'service workers would control every artefact on the shared origin');
    },
  });
}

// ---- CSS ----------------------------------------------------------------------

function lintCss(r: Reporter, file: string, css: string, firstLine: number) {
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)/gi)) {
    if (ABSOLUTE_URL.test(m[1])) r.add('no-external-css', file, firstLine + lineAt(css, m.index) - 1, `url(${m[1]}) loads from another host; vendor it`);
  }
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']?([^"');\s]+)/gi)) {
    if (ABSOLUTE_URL.test(m[1])) r.add('no-external-css', file, firstLine + lineAt(css, m.index) - 1, `@import ${m[1]} loads from another host; vendor it`);
  }
}

// ---- n8n workflows ---------------------------------------------------------------

interface N8nNode {
  name?: string;
  type?: string;
  parameters?: Record<string, unknown>;
  credentials?: Record<string, { name?: string }>;
}

const CODE_NODES = new Set(['n8n-nodes-base.code', 'n8n-nodes-base.function', 'n8n-nodes-base.functionItem']);
// Code that reaches the n8n host: processes, files, environment (secrets), module loading.
const SYSTEM_JS = /\brequire\s*\(|child_process|\bprocess\.(env|exit|binding|mainModule)\b|\bimport\s*\(|\bfrom\s+["'](?:node:)?(?:fs|child_process|os|net|vm)["']/;
const SYSTEM_PY = /^\s*(?:import|from)\s+(?:os|subprocess|sys|shutil|socket|ctypes|importlib)\b|\b__import__\s*\(|\bopen\s*\(/m;

function hostAllowed(host: string, allowed: string[]): boolean {
  return allowed.some((pattern) => {
    if (pattern.startsWith('*.')) return host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1;
    return host === pattern;
  });
}

function lintN8n(r: Reporter, policy: Policy, file: string, text: string) {
  let wf: { nodes?: N8nNode[] };
  try {
    wf = JSON.parse(text);
  } catch {
    return; // validate.sh reports broken JSON
  }
  const allowed = policy.n8n?.allowedHosts ?? [];
  const sensitive = (policy.n8n?.sensitiveCredentials ?? []).map((p) => new RegExp(p, 'i'));
  // Findings point at the node's line in workflow.json.
  const lineOf = (name: string) => {
    const i = text.indexOf(`"name": ${JSON.stringify(name)}`);
    return i >= 0 ? lineAt(text, i) : undefined;
  };

  for (const n of Array.isArray(wf.nodes) ? wf.nodes : []) {
    const name = String(n.name ?? '?');
    const type = String(n.type ?? '');
    const p = n.parameters ?? {};
    const at = lineOf(name);

    if (type === 'n8n-nodes-base.executeCommand') r.add('n8n-exec-command', file, at, `node "${name}" runs shell commands on the n8n host`);
    if (type === 'n8n-nodes-base.ssh') r.add('n8n-ssh', file, at, `node "${name}" runs commands over SSH`);
    if (CODE_NODES.has(type)) {
      const js = [p.jsCode, p.functionCode].filter((c): c is string => typeof c === 'string').join('\n');
      const py = typeof p.pythonCode === 'string' ? p.pythonCode : '';
      const hit = SYSTEM_JS.exec(js)?.[0] ?? SYSTEM_PY.exec(py)?.[0]?.trim();
      if (hit) r.add('n8n-code-system', file, at, `Code node "${name}" reaches the n8n host (${hit}); keep Code nodes to data shaping`);
    }
    if (type === 'n8n-nodes-base.httpRequest' && typeof p.url === 'string') {
      // Plain URLs, or the first literal URL inside an expression.
      const m = /(?:https?:)?\/\/([a-z0-9.-]+)/i.exec(p.url);
      if (m) {
        const host = m[1].toLowerCase();
        if (!hostAllowed(host, allowed)) r.add('n8n-http-host', file, at, `HTTP Request "${name}" calls ${host}, outside the loft (${allowed.join(', ')})`);
      }
    }
    if (type === 'n8n-nodes-base.webhook' && (!p.authentication || p.authentication === 'none')) {
      r.add('n8n-webhook-no-auth', file, at, `Webhook "${name}" accepts calls without authentication`);
    }
    for (const credType of Object.keys(n.credentials ?? {})) {
      if (sensitive.some((re) => re.test(credType))) {
        r.add('n8n-sensitive-credential', file, at, `node "${name}" uses a ${credType} credential; whoever imports it acts with that access`);
      }
    }
  }
}

// ---- Markdown -----------------------------------------------------------------

function lintMarkdown(r: Reporter, file: string, md: string) {
  // The viewer renders Markdown's raw HTML, so scripts and handlers would run.
  const prose = md.replace(/^(```|~~~)[\s\S]*?^\1/gm, (block) => block.replace(/[^\n]/g, ' '));
  for (const m of prose.matchAll(/<(script|iframe|object|embed|form)\b|\bon[a-z]+\s*=\s*["']/gi)) {
    r.add('md-raw-html', file, lineAt(prose, m.index), `raw HTML (${m[0].trim()}) in Markdown runs in the viewer; use plain Markdown`);
  }
  lintCss(r, file, prose.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi)?.join('\n') ?? '', 1);
}

function lineAt(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}
