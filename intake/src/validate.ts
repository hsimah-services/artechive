// Runs scripts/validate.sh, the same rule checks artechive-sync applies before
// publishing, and turns its output into findings.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Finding } from './findings.ts';

export interface ValidateResult {
  ok: boolean;
  summary: string;
  findings: Finding[];
}

export async function runValidate(scriptsDir: string, root: string, slug: string): Promise<ValidateResult> {
  const { code, out } = await run('sh', [
    join(scriptsDir, 'validate.sh'),
    '-d', join(root, 'artefacts'),
    '-r', join(root, 'retired.json'),
    slug,
  ]);
  const findings: Finding[] = [];
  let summary = '';
  for (const raw of out.split('\n')) {
    const line = raw.replaceAll(`${root}/artefacts/${slug}/`, '').replaceAll(`${root}/`, '');
    const m = /^(ERROR|warn)\s+[^:]+:\s+(.*)$/.exec(line);
    if (m) findings.push({ source: 'validate', severity: m[1] === 'ERROR' ? 'error' : 'warn', message: m[2] });
    else if (line.startsWith('validate:')) summary = line.slice('validate:'.length).trim();
  }
  if (code !== 0 && !findings.some((f) => f.severity === 'error')) {
    findings.push({ source: 'validate', severity: 'error', message: `validate.sh failed (exit ${code}): ${out.trim().slice(-500)}` });
  }
  return { ok: code === 0, summary: summary || `exit ${code}`, findings };
}

function run(cmd: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}
