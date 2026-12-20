// artechive-intake entry point.

import { Auth } from './auth.ts';
import { loadConfig } from './config.ts';
import { Store } from './db.ts';
import { Forgejo } from './forgejo.ts';
import { createHttpServer } from './http.ts';
import { IntakeService, type Check } from './service.ts';

const cfg = loadConfig();
const store = new Store(cfg.dbPath);
const interrupted = store.failInterrupted();
if (interrupted) console.log(`marked ${interrupted} interrupted submission(s) as error`);

const prune = () => {
  const n = store.prune(cfg.retentionDays);
  if (n) console.log(`pruned ${n} submission(s) older than ${cfg.retentionDays} days`);
};
prune();
setInterval(prune, 24 * 60 * 60 * 1000).unref();

const forgejo = new Forgejo(cfg.forgejoUrl, cfg.voyagrRepo, cfg.botToken, cfg.voyagrBranch);
const checks: Check[] = [];
const service = new IntakeService(cfg, forgejo, store, checks);
const server = createHttpServer(service, new Auth(forgejo, cfg.allowedPermissions));

server.listen(cfg.port, () => {
  console.log(`artechive-intake listening on :${cfg.port}; committing to ${cfg.voyagrRepo}@${cfg.voyagrBranch}`);
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    console.log(`${sig}: stopping`);
    server.close();
    store.close();
    process.exit(0);
  });
}
