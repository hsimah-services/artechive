// Minimal Forgejo API client: who is calling, may they submit, and reading and
// committing to the artefacts repo through the contents API.

export interface ForgejoUser {
  login: string;
  fullName: string;
  email: string;
}

export interface TreeFile {
  /** Path relative to the folder that was listed. */
  path: string;
  sha: string;
  size: number;
}

export interface FileChange {
  operation: 'create' | 'update' | 'delete';
  path: string;
  /** base64; not for delete. */
  content?: string;
  /** Current blob sha; required for update and delete. */
  sha?: string;
}

export interface CommitResult {
  sha: string;
  url: string;
}

export class ForgejoError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Forgejo {
  private readonly api: string;
  private readonly owner: string;
  private readonly repo: string;
  private readonly botToken: string;
  private readonly branch: string;

  constructor(baseUrl: string, repo: string, botToken: string, branch: string) {
    this.botToken = botToken;
    this.branch = branch;
    this.api = `${baseUrl}/api/v1`;
    const [owner, name] = repo.split('/');
    if (!owner || !name) throw new Error(`repo must be owner/name, got "${repo}"`);
    this.owner = owner;
    this.repo = name;
  }

  private async call(path: string, init: RequestInit & { token?: string } = {}): Promise<Response> {
    const { token = this.botToken, ...rest } = init;
    const res = await fetch(`${this.api}${path}`, {
      ...rest,
      headers: {
        accept: 'application/json',
        authorization: `token ${token}`,
        ...(rest.body ? { 'content-type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    return res;
  }

  private async json<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
    const res = await this.call(path, init);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ForgejoError(res.status, `Forgejo ${init.method ?? 'GET'} ${path}: ${res.status} ${text.slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  private repoPath(rest: string): string {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}${rest}`;
  }

  /** The user a personal token belongs to, or null if the token is not valid. */
  async whoami(token: string): Promise<ForgejoUser | null> {
    const res = await this.call('/user', { token });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new ForgejoError(res.status, `Forgejo GET /user: ${res.status}`);
    const u = (await res.json()) as { login: string; full_name?: string; email?: string };
    return { login: u.login, fullName: u.full_name || u.login, email: u.email || '' };
  }

  /** The user's effective permission on the artefacts repo: none, read, write, admin or owner. */
  async permission(login: string): Promise<string> {
    const res = await this.call(this.repoPath(`/collaborators/${encodeURIComponent(login)}/permission`));
    if (res.status === 404) return 'none';
    if (res.status === 403) {
      throw new ForgejoError(403, 'Forgejo refused the bot\'s permission lookup (403): the bot needs Administrator access on the artefacts repo, and its token needs repository access "All", not "Specific repositories"');
    }
    if (!res.ok) throw new ForgejoError(res.status, `Forgejo permission lookup: ${res.status}`);
    const p = (await res.json()) as { permission?: string };
    return p.permission ?? 'none';
  }

  /** Head commit of the branch. */
  async headSha(): Promise<string> {
    const b = await this.json<{ commit: { id: string } }>(this.repoPath(`/branches/${encodeURIComponent(this.branch)}`));
    return b.commit.id;
  }

  /** Text or binary file at the head of the branch, or null if missing. */
  async readFile(path: string): Promise<{ content: Buffer; sha: string } | null> {
    const res = await this.call(this.repoPath(`/contents/${encodePath(path)}?ref=${encodeURIComponent(this.branch)}`));
    if (res.status === 404) return null;
    if (!res.ok) throw new ForgejoError(res.status, `Forgejo read ${path}: ${res.status}`);
    const f = (await res.json()) as { type: string; content?: string; sha: string };
    if (f.type !== 'file') return null;
    return { content: Buffer.from(f.content ?? '', 'base64'), sha: f.sha };
  }

  /** Raw bytes of a blob by sha. */
  async readBlob(sha: string): Promise<Buffer> {
    const b = await this.json<{ content: string; encoding: string }>(this.repoPath(`/git/blobs/${sha}`));
    return Buffer.from(b.content, b.encoding === 'base64' ? 'base64' : 'utf8');
  }

  /** Every file under a folder at the head of the branch, or null if the folder doesn't exist. */
  async listFolder(folder: string): Promise<TreeFile[] | null> {
    const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
    const name = folder.slice(folder.lastIndexOf('/') + 1);
    const res = await this.call(this.repoPath(`/contents/${encodePath(parent)}?ref=${encodeURIComponent(this.branch)}`));
    if (res.status === 404) return null;
    if (!res.ok) throw new ForgejoError(res.status, `Forgejo list ${parent}: ${res.status}`);
    const entries = (await res.json()) as Array<{ name: string; type: string; sha: string }>;
    const dir = entries.find((e) => e.name === name && e.type === 'dir');
    if (!dir) return null;

    const files: TreeFile[] = [];
    for (let page = 1; ; page++) {
      const t = await this.json<{
        tree: Array<{ path: string; type: string; sha: string; size: number }>;
        truncated: boolean;
      }>(this.repoPath(`/git/trees/${dir.sha}?recursive=true&per_page=1000&page=${page}`));
      for (const e of t.tree) if (e.type === 'blob') files.push({ path: e.path, sha: e.sha, size: e.size });
      if (!t.truncated || t.tree.length === 0) break;
    }
    return files;
  }

  /** One commit with every change, authored by the submitter and committed by the bot. */
  async commit(
    message: string,
    changes: FileChange[],
    author: { name: string; email: string },
    committer: { name: string; email: string },
  ): Promise<CommitResult> {
    const r = await this.json<{ commit: { sha: string; html_url: string } }>(this.repoPath('/contents'), {
      method: 'POST',
      body: JSON.stringify({
        branch: this.branch,
        message,
        author,
        committer,
        files: changes.map((c) => ({
          operation: c.operation,
          path: c.path,
          ...(c.content !== undefined ? { content: c.content } : {}),
          ...(c.sha ? { sha: c.sha } : {}),
        })),
      }),
    });
    return { sha: r.commit.sha, url: r.commit.html_url };
  }
}

function encodePath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/');
}
