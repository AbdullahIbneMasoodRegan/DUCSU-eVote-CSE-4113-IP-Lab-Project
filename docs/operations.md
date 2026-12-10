# Operations — election day runbook (NFR-04, NFR-10)

Owner: M1.

## Before voting opens

1. **EC creates the ballot key:** `/admin/encryption` → generate → download the private key file (keep two
   copies offline) → upload the public key. The fingerprint shows on the observer dashboard.
2. **EC checks settings:** `/admin/settings` (code expiry, timeouts, rate limits, reminder time). They
   lock while voting is open.
3. **Back up:** `npm run backup` (writes `backups/ducsu-evote-<time>.json.gz`; with PostgreSQL client tools
   installed, `npm run backup -- --pg-dump` makes a `pg_dump` file instead). Keep it off shared drives:
   it contains voter emails.
4. **Uptime monitor:** create a free monitor (for example UptimeRobot, HTTP type) on
   `https://ducsu-evote-staging.onrender.com/api/health`, every 5 minutes. It alerts if the site goes down
   **and keeps the free Render instance awake** (Render sleeps a free service after 15 minutes without
   traffic, and the first request after that takes about a minute).
5. Check `/observer` shows the server online, the election, and the key fingerprint.

## While voting is open

- **Emails go out by themselves** (`/admin/notifications` shows progress): "voting is open" to everyone
  when it starts, and a reminder to voters who have not voted, 3 hours before it closes (EC setting).
  They are sent 50 at a time, once a minute (`NOTIFY_BATCH_SIZE`, `NOTIFY_INTERVAL_SECONDS`).
- **Gmail allows about 100 emails a day** from a free account (login codes included). With more voters
  than that, keep `NOTIFY_ENABLED=false` and rely on login codes, or lower the batch size so the remainder
  goes the next day. Seeded voters (`@ducsu-evote.test`) are skipped and do not count.
- Observers watch `/observer`.

## After voting closes

1. **Back up again** (`npm run backup`).
2. EC calculates results (M2), uploading the private key file at counting time; it is used in memory only.
3. EC publishes. The "results published" email goes to everyone automatically.

## Email setup (Gmail relay)

Real email goes out from the project Gmail account, **ducsu.evote@gmail.com**, through a small Google Apps
Script web app (`server/scripts/gmail-relay.gs`). It uses HTTPS, so it works on Render's free plan,
which blocks SMTP. Free Gmail allows about 100 emails a day.

1. Sign in to **script.google.com** as ducsu.evote@gmail.com → **New project**, name it `DUCSU eVote mail`.
2. Replace the editor contents with `server/scripts/gmail-relay.gs` and save.
3. **Project settings** (gear) → **Script properties** → add `SECRET` = a long random string, for example
   from `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`.
4. Back in the editor, choose `authorize` → **Run**, and allow "Send email as you" (Google warns that the
   app is unverified: **Advanced** → **Go to DUCSU eVote mail**).
5. **Deploy** → **New deployment** → type **Web app**; *Execute as:* **Me**; *Who has access:* **Anyone** →
   **Deploy**. Copy the **Web app URL** (ends in `/exec`). Opening it in a browser shows
   `{"ok":true,...}`.
6. On Render (and in your local `.env`): `MAIL_TRANSPORT=gscript`, `GSCRIPT_URL=<the URL>`,
   `GSCRIPT_SECRET=<the same secret>`, `MAIL_FROM="DUCSU eVote <ducsu.evote@gmail.com>"` (only the name
   is used; Gmail always sends from the account).

The secret stops anyone else from using the relay to send mail; it only ever sends one email to one
address. After changing the script, **Deploy → Manage deployments → Edit → Version: New version**, or the
URL keeps running the old code. To revoke it, archive the deployment or change `SECRET`.

## Restore

```bash
npm run migrate                                        # schema first
npm run restore -- backups/ducsu-evote-<time>.json.gz  # shows what it would do
npm run restore -- backups/ducsu-evote-<time>.json.gz --yes
```

Restore **replaces all data** in the database named by `DATABASE_URL`, in one transaction. A `.dump` file
restores with `pg_restore --clean --no-owner -d "<DATABASE_URL>" <file>`.

## Environment variables added in Phase 2

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_URL` | `http://localhost:5173` | Site address used in email links. **Set it on Render.** |
| `NOTIFY_ENABLED` | `true` in production, otherwise `false` | Runs the election email job. Keep it off on laptops that share the database with staging. |
| `MAIL_TRANSPORT` / `GSCRIPT_URL` / `GSCRIPT_SECRET` | `console` locally | Real email through the Gmail relay (see "Email setup"). |
| `NOTIFY_BATCH_SIZE` / `NOTIFY_INTERVAL_SECONDS` | 50 / 60 | Email batch size and pause. |
| `REMINDER_HOURS_BEFORE_CLOSE` | 3 | Default for the EC setting. |
| `RATE_LIMIT_*` | see `.env.example` | Defaults for the EC rate-limit settings. |

Only one server sends election emails at a time (a database lock), so a laptop and staging sharing one
database never send the same email twice.
