// Commit messages. The message is the permanent record of a submission: who,
// what each check said, the model, and, for a forced warn, why and over what.

import { formatFinding, type Finding, type Verdict } from './findings.ts';

export interface SubmitRecord {
  action: 'add' | 'clobber';
  slug: string;
  title: string;
  description: string;
  submissionId: string;
  submittedBy: string;
  validate: string;
  lint: string;
  review: string;
  reviewModel: string | null;
  verdict: Verdict;
  forced: { by: string; reason: string } | null;
  findings: Finding[];
}

export function submitMessage(r: SubmitRecord): string {
  const head = `${r.action === 'add' ? 'Add' : 'Clobber'} ${r.slug}: ${r.title}`;
  const lines = [head, '', wrap(r.description), ''];
  lines.push(`Submission: ${r.submissionId}`);
  lines.push(`Submitted-by: ${r.submittedBy}`);
  lines.push(`Validate: ${r.validate}`);
  lines.push(`Lint: ${r.lint}`);
  lines.push(`Review: ${r.forced ? `warn, forced by ${r.forced.by}` : r.review}`);
  if (r.reviewModel) lines.push(`Review-model: ${r.reviewModel}`);
  if (r.forced) {
    lines.push('', 'Force reason:', wrap(r.forced.reason, '  '));
  }
  const shown = r.findings.filter((f) => f.severity === 'warn');
  if (shown.length) {
    lines.push('', r.forced ? 'Overridden findings:' : 'Warnings:');
    for (const f of shown) lines.push(wrap(`- ${formatFinding(f)}`, '  ', true));
  }
  return lines.join('\n') + '\n';
}

export function deleteMessage(d: { slug: string; reason: string; by: string; submissionId: string }): string {
  return [
    `Delete ${d.slug}`,
    '',
    wrap(d.reason),
    '',
    `Submission: ${d.submissionId}`,
    `Deleted-by: ${d.by}`,
    `Retired: ${d.slug} can't be reused; /a/${d.slug}/ now answers "removed".`,
    '',
  ].join('\n');
}

/** Wraps at 72 columns; continuation lines get the indent. */
function wrap(text: string, indent = '', hanging = false): string {
  const out: string[] = [];
  for (const para of text.trim().split(/\n/)) {
    let line = hanging ? '' : indent;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const lineHasText = line.trim().length > 0;
      if (lineHasText && line.length + 1 + word.length > 72) {
        out.push(line);
        line = indent + word;
      } else {
        line += (lineHasText ? ' ' : '') + word;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}
