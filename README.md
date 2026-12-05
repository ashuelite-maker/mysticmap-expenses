# MysticMap Expenses

Expense submission and approval app for MysticMap. It runs in any browser on phones, tablets and computers, and can be installed to the home screen like a native app (PWA).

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

**Free plan limits to know**
- Render's free app goes to sleep after 15 minutes without visitors. The next visit takes up to about a minute to wake it. After that it is fast.
- Neon's free plan includes 1 GB of storage. Photos are shrunk on the phone before upload (usually 200 to 500 KB each), so that is roughly 2,000 to 4,000 receipts. Upgrade Neon or move receipts to object storage when you get close.
- Check [Render's](https://render.com/docs/free) and [Neon's](https://neon.com/docs/introduction/free-tier) current free plan terms, since they change over time.

**Backups:** Neon keeps a short restore history. For your own copy, run `pg_dump "$DATABASE_URL" > backup.sql` from time to time.

### Other ways to host

- **Docker (any server):** `cp .env.example .env`, edit it, then `docker compose up -d --build`. Put Caddy or nginx in front for HTTPS. Without `DATABASE_URL` it uses the built-in database kept in the Docker volume.
- The camera only works on **HTTPS** (or localhost), so always serve the app over HTTPS.

## Install on phones

Open the site in Safari (iPhone) or Chrome (Android) and choose *Add to Home Screen*. It opens full screen like an app.

## Project layout

```
server/
  index.js        Express app, auth, settings endpoints
  db.js           Postgres schema, first-run seed, Neon or built-in PGlite connection
  approvals.js    Approval matrix: rule matching and the approval chain
  fx.js           Exchange rates (live refresh plus stored rates)
  routes/         expenses, approvals and admin APIs
public/           Web app (HTML/CSS/JS, no build step), service worker, icons
test/             API tests (node --test)
```

## Possible next steps

- Email or Slack notifications when an expense needs approval
- Read amounts and dates from the receipt photo automatically (OCR)
- Group several bills into one trip or monthly claim
- Sign in with Google Workspace or Microsoft 365
- Move receipt files to object storage (S3, Cloudflare R2) if the database gets large
