# Backing up the D1 database

> Status: **planned, not yet implemented.** Notes + ready-to-run commands so we
> can wire this up later.

Two layers that protect against different failures. Do both.

## 1. Time Travel (in-platform, zero setup)

D1 keeps a point-in-time history for the last **30 days**. This covers accidental
deletes/bad writes, not Cloudflare account loss.

```sh
# See the current restore bookmark
npx wrangler d1 time-travel info idaho --remote

# Restore to a timestamp or bookmark
npx wrangler d1 time-travel restore idaho --remote --timestamp=2026-07-01T12:00:00Z
```

## 2. Off-platform exports (the real backup)

Portable SQL dump you control:

```sh
npx wrangler d1 export idaho --remote --output ./idaho-$(date +%F).sql
```

### Recommended: daily laptop job → Google Drive

Off-site, version-history, survives laptop loss. The DB is tiny and personal, so a
missed day (laptop off) doesn't matter.

Auth must be non-interactive — use a **scoped** Cloudflare API token (D1 read),
stored outside the repo (keychain / env), never committed:

```sh
# ~/bin/idaho-backup.sh
#!/bin/sh
export CLOUDFLARE_API_TOKEN="$(security find-generic-password -s idaho-cf-token -w)"
DEST="$HOME/Library/CloudStorage/GoogleDrive-<you>/My Drive/idaho-backups"
mkdir -p "$DEST"
cd /Users/brampling/src/my-own-private-idaho/backend
npx wrangler d1 export idaho --remote --output "$DEST/idaho-$(date +%F).sql"
# optional: prune dumps older than 90 days
find "$DEST" -name 'idaho-*.sql' -mtime +90 -delete
```

Schedule with `launchd` (preferred on macOS over cron) via a
`~/Library/LaunchAgents/com.idaho.backup.plist` running the script daily.

### Alternative: laptop-independent

If you want backups that don't depend on the laptop being awake:

- **GitHub Actions cron** — daily workflow runs `wrangler d1 export` with a
  `CLOUDFLARE_API_TOKEN` repo secret, uploads the dump to R2 (or a private repo).
- **Cloudflare Worker Cron Trigger** — scheduled Worker calls the D1 export REST
  API (`POST /accounts/{account_id}/d1/database/{database_id}/export`) and writes
  the result to an **R2** bucket. Fully serverless.

## Restore

```sh
# Recreate tables if needed, then load a dump into a (new/empty) DB
npx wrangler d1 execute idaho --remote --file ./idaho-YYYY-MM-DD.sql
```

## Decision

Start with **Time Travel + daily launchd export to Google Drive**. Graduate to the
Worker-cron-to-R2 option if laptop-independent durability becomes important.
