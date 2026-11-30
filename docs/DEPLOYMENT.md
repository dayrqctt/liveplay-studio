# Deployment (Phase 1)

This phase does not install a service or change Nginx. Build and run manually as the unprivileged project owner:

```sh
npm ci
npm run build
NODE_ENV=production HOST=127.0.0.1 PORT=8787 API_TOKEN="$(openssl rand -base64 48)" npm start
```

For durable use, set `API_TOKEN` through a protected environment file instead of shell history, set `DATABASE_PATH` to a private writable location, and back up SQLite consistently (including WAL considerations). Confirm the port is available before launch. Keep the process on loopback. Systemd, remote access, TLS, Nginx changes, and firewall changes are deferred to Phase 8 and require owner approval.
