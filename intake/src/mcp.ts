// MCP tools. A fresh server per request (stateless streamable HTTP), bound to
// the caller that request authenticated as.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { UserError, type Caller, type IntakeService } from './service.ts';
import type { Submission } from './db.ts';

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

function ok(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

async function guard(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (e) {
    const msg = e instanceof UserError ? e.message : `internal error: ${e instanceof Error ? e.message : String(e)}`;
    return { content: [{ type: 'text', text: msg }], isError: true };
  }
}

/** What an agent sees of a submission. */
export function publicSubmission(s: Submission) {
  return {
    id: s.id,
    status: s.status,
    action: s.action,
    slug: s.slug,
    verdict: s.verdict,
    findings: s.findings,
    message: s.message,
    review_model: s.review_model,
    forced_reason: s.forced_reason,
    commit: s.commit_url,
    submitted_by: s.submitted_by,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}

const fileSchema = z.object({
  path: z.string().describe('Path inside the artefact folder, e.g. "index.html" or "img/logo.png"'),
  content: z.string().describe('File content: text as-is, binary files base64-encoded'),
  encoding: z.enum(['utf8', 'base64']).optional().describe('"base64" for binary files; default "utf8"'),
});

const metaSchema = z.object({
  title: z.string().describe('Short human name, sentence case'),
  description: z.string().describe('One or two sentences: what it does and when you would use it'),
  tags: z.array(z.string()).optional().describe('Lowercase kebab-case tags, e.g. ["video", "tool"]'),
  made_with: z.string().optional().describe('Agent or model that made it, e.g. "Claude"'),
  prompt: z.string().optional().describe('The original ask in a sentence or two, without personal details'),
  hide_library_button: z
    .boolean()
    .optional()
    .describe("true to leave out artechive's logo button (top-right corner) on this page, e.g. for a full-screen tool. Leave it out otherwise."),
  from_template: z
    .string()
    .optional()
    .describe('Slug of the template to make this from (see list_templates). Then send only the files the template says to fill in, plus any extra ones they use; the service adds the rest.'),
  template: z
    .object({
      use_for: z.string().describe('What agents should use this template for'),
      files: z.record(z.string(), z.string()).describe('The files to fill in: path to a note on what goes in it. Every other file is copied unchanged into each artefact made from it.'),
    })
    .optional()
    .describe('Makes this artefact a template for others. Only when the user asks for a template.'),
});

const filesSchema = z.array(fileSchema).describe('Every file of the artefact. With meta.from_template, only the files to fill in');

export function buildMcpServer(service: IntakeService, caller: Caller): McpServer {
  const server = new McpServer(
    { name: 'artechive', version: '0.1.0' },
    {
      instructions:
        `Artechive keeps small self-contained web pages (HTML/CSS/JS) and Markdown documents that agents make, at ${service.publicUrl}. ` +
        'Read get_rules before making or submitting an artefact. Call list_templates before building anything: when a template fits, use it, so that similar things share one layout. preview_artefact serves a draft at a private, temporary URL without committing it. submit_artefact is asynchronous: poll get_submission every 15-30 seconds until the status is committed, unchanged, blocked, rejected or error. ' +
        'Only pass force when the user, having seen the warnings, insists; never force on your own judgement.',
    },
  );

  server.registerTool(
    'get_rules',
    {
      title: 'Artefact rules',
      description: 'The rules every artefact must follow (layout, no outside network, artefact.json). Read before building or submitting.',
      annotations: { readOnlyHint: true },
    },
    () => guard(() => service.rules()),
  );

  server.registerTool(
    'list_templates',
    {
      title: 'Templates',
      description:
        'Ready-made layouts for common kinds of artefact, such as a code snippet. Call this before building something new. ' +
        'If one fits, write only the files it lists (its notes say what goes in each) and submit them with meta.from_template set to its slug and its kind. ' +
        'The service adds the rest of the page, so there is no need to fetch or copy the template.',
      annotations: { readOnlyHint: true },
    },
    () => guard(() => service.listTemplates()),
  );

  server.registerTool(
    'submit_artefact',
    {
      title: 'Submit an artefact',
      description:
        'Submit a new artefact, or a replacement for an existing one (clobber_slug: true, sending every file). ' +
        'The service runs the rule checks, a lint pass and a model review, then commits to the artefacts repo with you as author. ' +
        'Returns a submission id at once; poll get_submission for the result. ' +
        'Outcomes: committed (live within about 5 minutes); unchanged (identical to what is published; nothing to do); rejected (errors: fix and resubmit, cannot be forced); ' +
        'blocked (warnings: fix and resubmit, or resubmit with force only if the user insists after seeing them); error.',
      inputSchema: {
        slug: z.string().describe('Permanent URL name, lowercase kebab-case, e.g. "mirror-teleprompter". Never reuse or rename.'),
        kind: z
          .enum(['html', 'md'])
          .describe('"html" needs index.html; "md" needs index.md (opens in the Markdown viewer)'),
        meta: metaSchema.describe('Becomes artefact.json; do not send artefact.json as a file'),
        files: filesSchema,
        clobber_slug: z.boolean().optional().describe('true to replace the existing artefact with this slug; its whole folder is overwritten'),
        force: z
          .object({ reason: z.string().describe("The user's reason for overriding the warnings, in their words") })
          .optional()
          .describe('Override warnings (never errors). Only when the user insists after seeing the warnings.'),
      },
    },
    (args) => guard(async () => publicSubmission(await service.submit(caller, args))),
  );

  server.registerTool(
    'preview_artefact',
    {
      title: 'Preview an artefact',
      description:
        'Try an artefact before submitting it. Runs the rule checks and lint (not the model review), and if the rule checks pass, ' +
        'serves it at a private URL under the real CSP and server config for about an hour. Nothing is committed or listed. ' +
        'Give the URL to the user to try, then submit_artefact with the same files. Takes the same arguments as submit_artefact, without clobber_slug or force. ' +
        'Returns status "ready" with url and expires_at, or "rejected" with the findings to fix.',
      inputSchema: {
        slug: z.string().describe('The slug it will have, lowercase kebab-case'),
        kind: z.enum(['html', 'md']),
        meta: metaSchema.describe('As for submit_artefact'),
        files: filesSchema,
      },
    },
    ({ slug, kind, meta, files }) => guard(() => service.preview(caller, { slug, kind, meta, files })),
  );

  server.registerTool(
    'get_submission',
    {
      title: 'Submission status',
      description: 'Status, verdict and findings of a submission or deletion.',
      inputSchema: { id: z.string().describe('Submission id from submit_artefact or delete_artefact') },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => guard(async () => publicSubmission(service.getSubmission(id))),
  );

  server.registerTool(
    'list_artefacts',
    {
      title: 'List artefacts',
      description: 'Published artefacts, newest first. Filter by text (slug, title, description, tags, template it was made from) or kind.',
      inputSchema: {
        query: z.string().optional().describe('Text to search for'),
        kind: z.enum(['html', 'md']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, kind }) => guard(() => service.list(query, kind)),
  );

  server.registerTool(
    'get_artefact',
    {
      title: 'Get an artefact',
      description: 'An artefact\'s metadata and files as committed, e.g. to change it and resubmit with clobber_slug: true. vendor/ files are listed without content unless include_vendor is set. So are files that come from its template: leave those out when you resubmit.',
      inputSchema: {
        slug: z.string(),
        include_vendor: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ slug, include_vendor }) => guard(() => service.get(slug, include_vendor)),
  );

  server.registerTool(
    'delete_artefact',
    {
      title: 'Delete an artefact',
      description:
        'Remove an artefact and retire its slug for good: the slug can never be reused and its URL answers "removed". ' +
        'Only when the user asks. Undo is a git revert by a maintainer.',
      inputSchema: {
        slug: z.string(),
        reason: z.string().describe('Why it is being removed; shown on the removed page and kept in retired.json'),
      },
      annotations: { destructiveHint: true },
    },
    ({ slug, reason }) => guard(async () => publicSubmission(await service.delete(caller, slug, reason))),
  );

  return server;
}
