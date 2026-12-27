// HTTP front: /mcp (MCP over streamable HTTP, stateless) and /api/* (the same
// tools as REST, for agents without MCP such as pi). Caddy routes both here.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Auth, AuthError } from './auth.ts';
import { ForgejoError } from './forgejo.ts';
import { buildMcpServer, publicSubmission } from './mcp.ts';
import { UserError, type Caller, type IntakeService } from './service.ts';

const MAX_BODY = 4 * 1024 * 1024;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createHttpServer(service: IntakeService, auth: Auth): Server {
  return createServer((req, res) => {
    handle(service, auth, req, res).catch((e) => {
      // Forgejo failures are the service's setup or Forgejo itself, not the caller: answer 502 with
      // the message, which names the call and never holds a token, so the caller can report it.
      const status = e instanceof AuthError || e instanceof UserError || e instanceof HttpError ? e.status
        : e instanceof ForgejoError ? 502 : 500;
      if (status >= 500) console.error(`${req.method} ${req.url}:`, e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : (e as Error).message });
      else res.end();
    });
  });
}

async function handle(service: IntakeService, auth: Auth, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://intake');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method ?? 'GET';

  if (path === '/healthz') return send(res, 200, { ok: true });
  if (path === '/api/rules' && method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
    return res.end(await service.rules());
  }

  if (path === '/mcp') {
    if (method !== 'POST') return send(res, 405, { error: 'this MCP server is stateless: POST only' }, { allow: 'POST' });
    const caller = await authenticate(auth, req, res, true);
    if (!caller) return;
    const body = await readJson(req);
    const server = buildMcpServer(service, caller);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
    return;
  }

  if (!path.startsWith('/api/')) return send(res, 404, { error: 'not found' });
  const caller = await authenticate(auth, req, res, false);
  if (!caller) return;

  let m: RegExpExecArray | null;
  if (path === '/api/submissions' && method === 'POST') {
    const body = (await readJson(req)) as Parameters<IntakeService['submit']>[1];
    return send(res, 202, publicSubmission(await service.submit(caller, body)));
  }
  if (path === '/api/previews' && method === 'POST') {
    const body = (await readJson(req)) as Parameters<IntakeService['preview']>[1];
    return send(res, 200, await service.preview(caller, body));
  }
  if ((m = /^\/api\/submissions\/([\w-]+)$/.exec(path)) && method === 'GET') {
    return send(res, 200, publicSubmission(service.getSubmission(m[1])));
  }
  if (path === '/api/artefacts' && method === 'GET') {
    return send(res, 200, await service.list(url.searchParams.get('query') ?? undefined, url.searchParams.get('kind') ?? undefined));
  }
  if (path === '/api/templates' && method === 'GET') return send(res, 200, await service.listTemplates());
  if ((m = /^\/api\/artefacts\/([a-z0-9-]+)$/.exec(path))) {
    if (method === 'GET') return send(res, 200, await service.get(m[1], url.searchParams.get('include_vendor') === 'true'));
    if (method === 'DELETE') {
      const body = (await readJson(req)) as { reason?: string };
      return send(res, 200, publicSubmission(await service.delete(caller, m[1], body?.reason ?? '')));
    }
  }
  return send(res, 404, { error: 'not found' });
}

async function authenticate(auth: Auth, req: IncomingMessage, res: ServerResponse, mcp: boolean): Promise<Caller | null> {
  try {
    return await auth.resolve(req.headers.authorization);
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    const headers: Record<string, string> = e.status === 401 ? { 'www-authenticate': 'Bearer realm="artechive"' } : {};
    if (mcp) {
      send(res, e.status, { jsonrpc: '2.0', error: { code: -32001, message: e.message }, id: null }, headers);
    } else {
      send(res, e.status, { error: e.message }, headers);
    }
    return null;
  }
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, `request body over ${MAX_BODY} bytes`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body, null, 2) + '\n');
}
