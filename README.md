# MysticMap Expenses

Expense submission and approval app for MysticMap. It has:

- **Native iOS and Android apps** (in [`mobile/`](mobile/README.md), built with Expo / React Native from one codebase).
- **A web app** that runs in any browser and can be installed to the home screen (PWA). Admins use it for setup.
- **One backend server** (Node.js + PostgreSQL) that both apps share. It stores users, expenses, approvals and bill files.

## What it does

- **Capture bills**: on a phone, *Take photo* opens the camera. On a laptop it opens the webcam. *Upload file* accepts photos and PDFs. Large photos are shrunk on the device before upload.
- **Multi-currency**: every expense stores the bill currency, the amount, the **exchange rate**, and the amount converted to the base currency (**INR** by default). Rates refresh automatically every 6 hours from a free FX service. Admins can set rates by hand, and employees can change the rate on an expense to match their bank or card statement.
- **Backend + database**: a Node.js server with a PostgreSQL database stores users, expenses, the approval history and the receipt images. In production it uses any Postgres (a free [Neon](https://neon.com) database works). On your own computer it needs no setup: it uses a built-in Postgres (PGlite) saved in the `data/` folder.
- **Approval matrix**: admins set rules by department, category and amount range (in INR). Each rule has ordered steps: *employee's manager*, *anyone with a role* (Manager / Finance / Admin), or *a specific person*. The most specific matching rule wins. Nobody can approve their own expense.
- **Approvals tab**: approvers see what is waiting for them, with a badge count, and can approve (with an optional comment) or reject (a reason is required). History shows past decisions.
- **Finance view**: company-wide list with filters, totals by status, *Mark as paid*, and CSV export that includes the currency, amount, exchange rate and INR amount.
- **Roles**: Employee, Manager, Finance, Admin.

### Default approval matrix (editable under Admin → Approval matrix)

| Amount (INR)       | Steps                                   |
|--------------------|-----------------------------------------|
| Under 10,000       | Employee's manager                      |
| 10,000 to 50,000   | Manager → Finance                       |
| 50,000 and above   | Manager → Finance → Admin               |

## Run it locally

Needs Node.js 20 or newer. No database setup needed: without `DATABASE_URL` it uses a built-in Postgres saved in `data/`.

```bash
npm install
cp .env.example .env        # set ADMIN_EMAIL / ADMIN_PASSWORD
SEED_DEMO=1 npm start       # demo users are optional
```

Open http://localhost:3000 and sign in with the admin account. With `SEED_DEMO=1` you also get `employee@`, `manager@` and `finance@mysticmap.com` (password `Demo123!`).

Then, in **Admin**:
1. **People**: add your staff, set each person's department and manager.
2. **Approval matrix**: adjust the rules to match your policy.
3. **Settings**: choose which currencies appear on the form.

Run the tests with `npm test`.

## Deploy for free (Render + Neon)

Both have free plans, and this setup needs no paid disk because everything, including receipt photos, is stored in the database.

**1. Create the database on Neon**
1. Sign up at [neon.com](https://neon.com) and create a project (pick the region closest to you, e.g. Singapore or Mumbai).
2. On the project dashboard, click **Connect** and copy the connection string. It looks like `postgresql://user:password@ep-xxxx.aws.neon.tech/neondb?sslmode=require`.

**2. Deploy the app on Render**
1. Sign up at [render.com](https://render.com) with your GitHub account.
2. Click **New → Blueprint**, pick the `mysticmap-expenses` repo, and click **Apply**. The `render.yaml` file selects the **Free** plan.
3. When Render asks, paste the Neon connection string into `DATABASE_URL`, and choose the admin email and password.
4. Wait for the deploy to finish, then open the `https://mysticmap-expenses-xxxx.onrender.com` address Render gives you and sign in with that admin account.

The app creates its tables and the default approval matrix on first start.

**3. (Optional, recommended) Store bill files on Cloudflare R2**

By default bill photos and PDFs are saved in the database, which is simplest. To keep the database small, put them in Cloudflare R2 instead. Its free plan includes 10 GB of storage and has no download fees.
1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **R2 Object Storage** and create a bucket (e.g. `mysticmap-bills`). Leave it private.
2. Under **R2 → Manage API tokens**, create a token with *Object Read & Write* on that bucket. Copy the *Access Key ID*, the *Secret Access Key* and the *S3 endpoint* (`https://<account-id>.r2.cloudflarestorage.com`).
3. In Render, open the service's **Environment** tab and add `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`. Render redeploys by itself.

New bills then go to R2. Bills uploaded before that stay in the database and keep working. Any S3-compatible storage works the same way (AWS S3, Backblaze B2, MinIO); set `S3_REGION` if your provider needs one.

**Free plan limits to know**
- Render's free app goes to sleep after 15 minutes without visitors. The next visit takes up to about a minute to wake it. After that it is fast.
- Neon's free plan includes 1 GB of storage. If bills are kept in the database, that is roughly 2,000 to 4,000 receipts (photos are shrunk on the phone to about 200 to 500 KB each). With R2 turned on, the database only holds the expense records, which take far less space.
- Check [Render's](https://render.com/docs/free), [Neon's](https://neon.com/docs/introduction/free-tier) and [Cloudflare R2's](https://developers.cloudflare.com/r2/pricing/) current free plan terms, since they change over time.

**Backups:** Neon keeps a short restore history. For your own copy, run `pg_dump "$DATABASE_URL" > backup.sql` from time to time.

### Other ways to host

- **Docker (any server):** `cp .env.example .env`, edit it, then `docker compose up -d --build`. Put Caddy or nginx in front for HTTPS. Without `DATABASE_URL` it uses the built-in database kept in the Docker volume.
- The camera only works on **HTTPS** (or localhost), so always serve the app over HTTPS.

## Phone apps (iOS and Android)

The native apps live in [`mobile/`](mobile/README.md). They use the same server and the same accounts as the web app. See [mobile/README.md](mobile/README.md) to try them on your phone and to publish them to the App Store and Google Play.

The web app can also be installed on a phone: open the site in Safari (iPhone) or Chrome (Android) and choose *Add to Home Screen*.

## Project layout

```
server/
  index.js        Express app, auth, settings endpoints
  db.js           Postgres schema, first-run seed, Neon or built-in PGlite connection
  approvals.js    Approval matrix: rule matching and the approval chain
  fx.js           Exchange rates (live refresh plus stored rates)
  storage.js      Bill files: in the database, or in S3-compatible storage (Cloudflare R2)
  routes/         expenses, approvals and admin APIs
public/           Web app (HTML/CSS/JS, no build step), service worker, icons
test/             API tests (node --test)
mobile/           iOS and Android app (Expo / React Native)
```

## Possible next steps

- Email or Slack notifications when an expense needs approval
- Read amounts and dates from the receipt photo automatically (OCR)
- Group several bills into one trip or monthly claim
- Sign in with Google Workspace or Microsoft 365
- Push notifications on the phone when an expense needs your approval
