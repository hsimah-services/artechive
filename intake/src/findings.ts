// What every check reports, and how findings combine into a verdict.

export type Source = 'validate' | 'lint' | 'review';
export type Severity = 'error' | 'warn';

export interface Finding {
  source: Source;
  severity: Severity;
  message: string;
  rule?: string;
  file?: string;
  line?: number;
}

export type Verdict = 'pass' | 'warn' | 'reject';

/** Any error rejects; otherwise any warning warns. */
export function verdictOf(findings: Finding[]): Verdict {
  if (findings.some((f) => f.severity === 'error')) return 'reject';
  if (findings.some((f) => f.severity === 'warn')) return 'warn';
  return 'pass';
}

export function formatFinding(f: Finding): string {
  const where = f.file ? ` ${f.file}${f.line ? `:${f.line}` : ''}` : '';
  const rule = f.rule ? ` ${f.rule}` : '';
  return `[${f.source}${rule}]${where} ${f.message}`;
}
