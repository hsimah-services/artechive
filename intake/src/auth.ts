// Callers authenticate with their own Forgejo token (scope read:user is enough).
// The service asks Forgejo who it belongs to and whether that user can write
// to voyagr. Answers are cached briefly, keyed by a hash of the token.

import { createHash } from 'node:crypto';
import type { Forgejo } from './forgejo.ts';
import type { Caller } from './service.ts';

const TTL_MS = 5 * 60 * 1000;

export class AuthError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Auth {
  private cache = new Map<string, { caller: Caller; until: number }>();
  private readonly forgejo: Forgejo;
  private readonly allowed: string[];

  constructor(forgejo: Forgejo, allowed: string[]) {
    this.forgejo = forgejo;
    this.allowed = allowed;
  }

  /** Resolves "Authorization: Bearer <token>" (or "token <token>") to an allowed caller. */
  async resolve(header: string | undefined): Promise<Caller> {
    const m = /^(?:bearer|token)\s+(\S+)$/i.exec(header ?? '');
    if (!m) throw new AuthError(401, 'send your Forgejo token as "Authorization: Bearer <token>"');
    const token = m[1];
    const key = createHash('sha256').update(token).digest('hex');
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.caller;

    const user = await this.forgejo.whoami(token);
    if (!user) throw new AuthError(401, 'Forgejo did not accept that token');
    const perm = await this.forgejo.permission(user.login);
    if (!this.allowed.includes(perm)) {
      throw new AuthError(403, `${user.login} has "${perm}" access to the artefacts repo; submitting needs one of ${this.allowed.join(', ')}`);
    }
    const caller: Caller = { login: user.login, name: user.fullName, email: user.email };
    this.cache.set(key, { caller, until: Date.now() + TTL_MS });
    if (this.cache.size > 100) {
      for (const [k, v] of this.cache) if (v.until <= Date.now()) this.cache.delete(k);
    }
    return caller;
  }
}
