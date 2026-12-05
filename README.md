# MysticMap Expenses

Expense submission and approval app for MysticMap. It runs in any browser on phones, tablets and computers, and can be installed to the home screen like a native app (PWA).

## What it does

- **Capture bills**: on a phone, *Take photo* opens the camera. On a laptop it opens the webcam. *Upload file* accepts photos and PDFs. Large photos are shrunk on the device before upload.
- **Multi-currency**: every expense stores the bill currency, the amount, the **exchange rate**, and the amount converted to the base currency (**INR** by default). Rates refresh automatically every 6 hours from a free FX service. Admins can set rates by hand, and employees can change the rate on an expense to match their bank or card statement.
- **Backend + database**: a Node.js server with a SQLite database stores users, expenses, the approval history and the receipt images (all in one file, `data/expenses.db`).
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

Needs Node.js 20 or newer.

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

## Deploy

The camera only works on **HTTPS** (or localhost), so deploy behind HTTPS. Whatever host you pick, the `DATA_DIR` folder must be on a **persistent disk**, because it holds the database and every receipt image.

**Docker (any VPS, e.g. AWS Lightsail, DigitalOcean, Hetzner):**

```bash
cp .env.example .env   # edit it
docker compose up -d --build
```

Put Caddy or nginx in front for HTTPS.

**Render (easiest):** in Render choose *New → Blueprint*, pick this repo, and enter the admin email and password when asked. `render.yaml` sets up HTTPS, a 5 GB persistent disk at `/data` and a random `JWT_SECRET`. It needs a paid instance type, because free instances have no persistent disk (see https://render.com/pricing).

**Railway / Fly.io:** deploy from the GitHub repo with the Dockerfile, attach a persistent volume mounted at `/data`, and set the environment variables from `.env.example`.

**Backups:** copy `data/expenses.db` (for example nightly). It contains everything.

## Install on phones

Open the site in Safari (iPhone) or Chrome (Android) and choose *Add to Home Screen*. It opens full screen like an app.

## Project layout

```
server/
  index.js        Express app, auth, settings endpoints
  db.js           SQLite schema and first-run seed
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
- Move to PostgreSQL and S3 storage if you grow past a few hundred users
