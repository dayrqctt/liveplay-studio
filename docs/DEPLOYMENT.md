# Production deployment preparation

Build with the repository lockfile on the target Node.js 26 runtime using `npm ci` and `npm run build`. Phase 8 includes a systemd unit template in `deploy/liveplay-studio.service`. Installation, service activation, SSH forwarding changes, and any public exposure require owner approval. Review the paths and service account in the template before installation.

## Configuration and verification

Create or update a private `.env` with permissions `0600`. Generate an owner token with `openssl rand -base64 48` and put it directly in the file using a trusted editor. Set `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=8787`, and an explicit disk `DATABASE_PATH` under the repository data directory. Confirm the port is free and the directory is private and writable by the service account. Keep `DOCS_ENABLED=false`, `SIMULATOR_ENABLED=false`, and `TIKTOK_ENABLED=false` for the initial release. Use an explicit loopback browser origin if enabling CORS.

For a manual loopback check, use `npm start` from the repository root. For a systemd rollout after approval, review `systemd-analyze verify deploy/liveplay-studio.service` output before installing the unit and starting it. Check journal startup and shutdown messages, `/health`, and `/ready`. Run `node scripts/smoke.mjs` with the matching `SMOKE_BASE_URL` and `SMOKE_TOKEN` supplied via a protected environment. The script verifies liveness, readiness, authenticated HTTP, anonymous rejection and authenticated Socket.IO. Inspect the live listener address after starting and document the deployed revision.

An existing authorized SSH connection can provide owner-only access if forwarding is already permitted and approved. Bind the client endpoint to local loopback, for example `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8787:127.0.0.1:8787 <approved-vps-alias>`. Open `http://127.0.0.1:8787` on the client. Keep both ends on loopback. Leave any SSH server configuration, proxy, DNS and firewall decisions to the separately approved rollout.

## Backup and restore

Create a mode-`0700` backup directory on storage that supports hard links. Use SQLite's online backup API to include committed WAL changes and check snapshot integrity before publishing it.

```sh
node scripts/sqlite-snapshot.mjs data/liveplay.sqlite data/backups/liveplay-2026-12-01.sqlite
```

Each run needs a fresh destination filename. The script creates the destination with mode `0600` and refuses to overwrite an existing file. Keep a private copy in an independently approved backup location. Choose retention based on recovery needs and the sensitivity of event history. Keep application secrets in a separately protected store.

Rehearse restore to a fresh path using the same command with a backup as source and a fresh database filename as destination. Start the matching application build with that database, an isolated loopback port, and outbound integrations disabled. Verify readiness and representative stored records. For actual recovery, stop the approved LivePlay service first, preserve the failed database and any sidecar files, point `DATABASE_PATH` at the fresh restored path, and start the compatible build. Never replace an open database or mix old WAL files with the restored database.

## Rollback and operating limits

Record the built Git revision and a verified pre-upgrade snapshot before applying migrations. If an upgrade fails, stop LivePlay, keep the failed files for diagnosis, restore the pre-upgrade snapshot at a fresh path, and start the previous compatible build. Recheck readiness, authorization and event flow. The app applies migrations at startup. Point-in-time restore may lose commits after the snapshot.

Use the existing queue, worker, and retention defaults as the initial configuration. Use isolated disk-backed inputs for load tests and track queue pressure, CPU, memory, free disk, database and WAL growth. Phase 7 used fixtures. Real TikTok LIVE verification, sustained production traffic, and installed-service operation remain outstanding.
