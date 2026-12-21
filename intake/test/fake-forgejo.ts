// An in-memory stand-in for the parts of Forgejo's API the intake uses.

import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';

export interface Commit {
  message: string;
  author: { name: string; email: string };
  committer: { name: string; email: string };
  files: Array<{ operation: string; path: string; content?: string; sha?: string }>;
}

const sha = (b: Buffer) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');

export class FakeForgejo {
  files = new Map<string, Buffer>();
  commits: Commit[] = [];
  tokens = new Map<string, { login: string; full_name: string; email: string; permission: string }>();
  url = '';
  /** Set to make collaborator permission lookups fail, as Forgejo does for a bot token without admin access. */
  permissionStatus: number | null = null;
  private server: Server | null = null;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const r = this.route(req.method ?? 'GET', req.url ?? '/', req.headers.authorization ?? '', body);
        res.writeHead(r.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r.body ?? {}));
      });
    });
    await new Promise<void>((ok) => this.server!.listen(0, '127.0.0.1', ok));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise((ok) => this.server?.close(ok));
  }

  put(path: string, content: string | Buffer) {
    this.files.set(path, Buffer.from(content));
  }

  private route(method: string, raw: string, authz: string, body: string): { status: number; body?: unknown } {
    const url = new URL(raw, 'http://x');
    const p = decodeURIComponent(url.pathname.replace(/^\/api\/v1/, ''));
    const token = authz.replace(/^token /, '');
    let m: RegExpExecArray | null;

    if (p === '/user') {
      const u = this.tokens.get(token);
      return u ? { status: 200, body: { login: u.login, full_name: u.full_name, email: u.email } } : { status: 401 };
    }
    if (token !== 'bot-token') return { status: 401 };

    if ((m = /^\/repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(p))) {
      if (this.permissionStatus) return { status: this.permissionStatus, body: { message: 'Only admins can query all permissions' } };
      const u = [...this.tokens.values()].find((t) => t.login === m![1]);
      return u ? { status: 200, body: { permission: u.permission } } : { status: 404 };
    }
    if (/^\/repos\/[^/]+\/[^/]+\/branches\/main$/.test(p)) return { status: 200, body: { commit: { id: 'head' } } };
    if ((m = /^\/repos\/[^/]+\/[^/]+\/git\/blobs\/(.+)$/.exec(p))) {
      const data = [...this.files.values()].find((d) => sha(d) === m![1]);
      return data ? { status: 200, body: { content: data.toString('base64'), encoding: 'base64' } } : { status: 404 };
    }
    if ((m = /^\/repos\/[^/]+\/[^/]+\/git\/trees\/tree:(.+)$/.exec(p))) {
      const dir = m[1] + '/';
      const tree = [...this.files].filter(([k]) => k.startsWith(dir)).map(([k, d]) => ({ path: k.slice(dir.length), type: 'blob', sha: sha(d), size: d.length }));
      return { status: 200, body: { tree, truncated: false } };
    }
    if ((m = /^\/repos\/[^/]+\/[^/]+\/contents\/?(.*)$/.exec(p)) && method === 'GET') {
      const path = m[1];
      const file = this.files.get(path);
      if (file) return { status: 200, body: { type: 'file', content: file.toString('base64'), sha: sha(file) } };
      const prefix = path ? path + '/' : '';
      const names = new Map<string, string>();
      for (const k of this.files.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const [first, ...more] = rest.split('/');
        names.set(first, more.length ? 'dir' : 'file');
      }
      if (!names.size) return { status: 404 };
      return { status: 200, body: [...names].map(([name, type]) => ({ name, type, sha: type === 'dir' ? `tree:${prefix}${name}` : 'x' })) };
    }
    if (/^\/repos\/[^/]+\/[^/]+\/contents$/.test(p) && method === 'POST') {
      const c = JSON.parse(body) as Commit;
      for (const f of c.files) {
        const cur = this.files.get(f.path);
        if (f.operation === 'create' && cur) return { status: 422, body: { message: 'exists' } };
        if (f.operation !== 'create' && (!cur || sha(cur) !== f.sha)) return { status: 409, body: { message: `sha mismatch ${f.path}` } };
      }
      for (const f of c.files) {
        if (f.operation === 'delete') this.files.delete(f.path);
        else this.files.set(f.path, Buffer.from(f.content!, 'base64'));
      }
      this.commits.push(c);
      const n = this.commits.length.toString(16).padStart(40, '0');
      return { status: 201, body: { commit: { sha: n, html_url: `${this.url}/commit/${n}` } } };
    }
    return { status: 404, body: { message: `fake: no route ${method} ${p}` } };
  }
}
