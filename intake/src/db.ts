// Submission history in SQLite (node:sqlite). Holds status and findings, never
// the submitted files. Rows older than the retention period are pruned.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Finding, Verdict } from './findings.ts';

export type Status = 'queued' | 'checking' | 'reviewing' | 'committing' | 'committed' | 'unchanged' | 'blocked' | 'rejected' | 'error';
export type Action = 'add' | 'clobber' | 'delete';

export interface Submission {
  id: string;
  created_at: string;
  updated_at: string;
  submitted_by: string;
  action: Action;
  slug: string;
  kind: string | null;
  status: Status;
  verdict: Verdict | null;
  forced_reason: string | null;
  findings: Finding[];
  review_model: string | null;
  commit_sha: string | null;
  commit_url: string | null;
  message: string | null;
}

type Row = Omit<Submission, 'findings'> & { findings: string };

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        submitted_by TEXT NOT NULL,
        action TEXT NOT NULL,
        slug TEXT NOT NULL,
        kind TEXT,
        status TEXT NOT NULL,
        verdict TEXT,
        forced_reason TEXT,
        findings TEXT NOT NULL DEFAULT '[]',
        review_model TEXT,
        commit_sha TEXT,
        commit_url TEXT,
        message TEXT
      );
      CREATE INDEX IF NOT EXISTS submissions_created ON submissions (created_at);
    `);
  }

  create(s: Pick<Submission, 'id' | 'submitted_by' | 'action' | 'slug' | 'kind' | 'status'> & Partial<Submission>): Submission {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO submissions (id, created_at, updated_at, submitted_by, action, slug, kind, status, forced_reason, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(s.id, now, now, s.submitted_by, s.action, s.slug, s.kind ?? null, s.status, s.forced_reason ?? null, s.message ?? null);
    return this.get(s.id)!;
  }

  update(id: string, patch: Partial<Omit<Submission, 'id' | 'created_at'>>): void {
    const cols: string[] = ['updated_at = ?'];
    const vals: Array<string | number | null> = [new Date().toISOString()];
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'updated_at') continue;
      cols.push(`${k} = ?`);
      vals.push(k === 'findings' ? JSON.stringify(v) : ((v as string | number | null) ?? null));
    }
    this.db.prepare(`UPDATE submissions SET ${cols.join(', ')} WHERE id = ?`).run(...vals, id);
  }

  get(id: string): Submission | null {
    const row = this.db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) as Row | undefined;
    return row ? { ...row, findings: JSON.parse(row.findings) as Finding[] } : null;
  }

  /** Marks work that a restart cut off; its files were only in memory. */
  failInterrupted(): number {
    const r = this.db
      .prepare(
        `UPDATE submissions SET status = 'error', message = 'interrupted by a service restart; submit again', updated_at = ?
         WHERE status IN ('queued', 'checking', 'reviewing', 'committing')`,
      )
      .run(new Date().toISOString());
    return Number(r.changes);
  }

  prune(days: number): number {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    return Number(this.db.prepare('DELETE FROM submissions WHERE created_at < ?').run(cutoff).changes);
  }

  close(): void {
    this.db.close();
  }
}
