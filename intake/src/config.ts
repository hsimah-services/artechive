// Runtime configuration, all from the environment (deploy/.env).

export interface ReviewConfig {
  /** "openai-compatible" (llama-swap, or any /v1/chat/completions server) or "none" to skip. */
  provider: 'openai-compatible' | 'none';
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackModel: string;
  timeoutMs: number;
  /** Characters of artefact text (outside vendor/) the reviewer will read. */
  maxChars: number;
}

export interface Config {
  port: number;
  publicUrl: string;
  forgejoUrl: string;
  /** owner/name of the artefacts repo. */
  voyagrRepo: string;
  voyagrBranch: string;
  botToken: string;
  botName: string;
  botEmail: string;
  dbPath: string;
  scriptsDir: string;
  rulesPath: string;
  policyPath: string;
  catalogUrl: string;
  maxBundleBytes: number;
  maxFiles: number;
  retentionDays: number;
  /** Forgejo repository permissions that may submit and delete. */
  allowedPermissions: string[];
  /** Where previews are written (a volume nginx serves at /preview/); empty turns previews off. */
  previewDir: string;
  previewTtlMinutes: number;
  maxPreviews: number;
  review: ReviewConfig;
}

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required environment variable ${name}`);
}

function int(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

export function loadConfig(): Config {
  const provider = env('REVIEW_PROVIDER', 'openai-compatible');
  if (provider !== 'openai-compatible' && provider !== 'none') {
    throw new Error('REVIEW_PROVIDER must be "openai-compatible" or "none"');
  }
  // Without a default, so that a missing setting stops intake instead of pointing it at someone else's host.
  const reviewBaseUrl = provider === 'none' ? env('REVIEW_BASE_URL', '') : env('REVIEW_BASE_URL');
  return {
    port: int('PORT', 3000),
    publicUrl: env('PUBLIC_URL').replace(/\/$/, ''),
    forgejoUrl: env('FORGEJO_URL').replace(/\/$/, ''),
    voyagrRepo: env('VOYAGR_REPO_NAME'),
    voyagrBranch: env('VOYAGR_BRANCH', 'main'),
    botToken: env('FORGEJO_BOT_TOKEN'),
    botName: env('BOT_NAME', 'artechive-bot'),
    botEmail: env('BOT_EMAIL'),
    dbPath: env('DB_PATH', '/data/intake.sqlite'),
    scriptsDir: env('SCRIPTS_DIR', '/opt/artechive/scripts'),
    rulesPath: env('RULES_PATH', '/opt/artechive/docs/artefact-rules.md'),
    policyPath: env('POLICY_PATH', '/opt/artechive/policy.json'),
    catalogUrl: env('CATALOG_URL', 'http://artechive:8080/catalog.json'),
    maxBundleBytes: int('MAX_BUNDLE_BYTES', 2 * 1024 * 1024),
    maxFiles: int('MAX_FILES', 200),
    retentionDays: int('RETENTION_DAYS', 180),
    allowedPermissions: env('ALLOWED_PERMISSIONS', 'write,admin,owner').split(',').map((s) => s.trim()),
    previewDir: env('PREVIEW_DIR', ''),
    previewTtlMinutes: int('PREVIEW_TTL_MINUTES', 60),
    maxPreviews: int('MAX_PREVIEWS', 50),
    review: {
      provider,
      baseUrl: reviewBaseUrl.replace(/\/$/, ''),
      apiKey: env('REVIEW_API_KEY', ''),
      model: env('REVIEW_MODEL', 'gpt-oss-120b'),
      fallbackModel: env('REVIEW_FALLBACK_MODEL', ''),
      timeoutMs: int('REVIEW_TIMEOUT_MS', 10 * 60 * 1000),
      maxChars: int('REVIEW_MAX_CHARS', 100_000),
    },
  };
}
