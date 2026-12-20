# Deploying artechive on space-needle

Everything Docker lives in this repo. The-loft only points at a release tag, holds the `.env`, and owns the Caddy route. Until `loft-ctl` can run services defined in other repos, deploy by hand.

## First time

1. Check out a release tag:

   ```bash
   sudo git clone --branch v0.1.0 ssh://git@kennl.loft.hsimah.com:2222/hsimah-services/artechive.git /srv/artechive
   ```

2. Create a deploy key so artechive-sync can read voyagr, and record kennl's host key:

   ```bash
   sudo install -d -m 700 -o 1003 -g 1003 /etc/loft/artechive
   sudo ssh-keygen -t ed25519 -N '' -C artechive-sync -f /etc/loft/artechive/voyagr_deploy
   sudo chown 1003:1003 /etc/loft/artechive/voyagr_deploy /etc/loft/artechive/voyagr_deploy.pub
   ssh-keyscan -p 2222 kennl.loft.hsimah.com | sudo tee /etc/loft/artechive/known_hosts
   ```

   Add the public key in Forgejo: voyagr → Settings → Deploy keys, **read-only**.

3. `.env`: `sudo cp /srv/artechive/deploy/.env.example /srv/artechive/deploy/.env`. The defaults match the paths above.

4. Start it:

   ```bash
   sudo docker compose -f /srv/artechive/deploy/compose.yaml up -d --build
   sudo docker logs artechive-sync    # expect "published <commit> (N artefacts)"
   ```

5. In the-loft, add the route to `services/mushr/Caddyfile` (LAN and Tailscale only, never the tunnel), then reload Mushr:

   ```caddyfile
   artefacts.{$LOFT_DOMAIN} {
   	import cloudflare_tls
   	reverse_proxy artechive:8080
   }
   ```

   Once the intake service exists, `/mcp` and `/api/*` go to `artechive-intake:3000` (see that phase's notes). Health URL: `https://artefacts.loft.hsimah.com/healthz`.

## Updating the service

```bash
cd /srv/artechive && sudo git fetch --tags && sudo git checkout v0.2.0
sudo docker compose -f deploy/compose.yaml up -d --build
```

Roll back by checking out the previous tag and running the same command.

## Artefacts

No action is needed: artechive-sync publishes voyagr's `main` within `SYNC_INTERVAL` seconds (default 300). `https://artefacts.loft.hsimah.com/status.json` shows the live commit. If the logs show `failed validation`, the commit named there is held back and the previous one stays live. Fix voyagr and the next commit is picked up.
