// Receipts in S3-compatible object storage (e.g. Cloudflare R2), using a fake bucket server.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');

const bucket = new Map(); // path -> Buffer
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    assert.match(req.headers.authorization || '', /^AWS4-HMAC-SHA256 /);
    if (req.method === 'PUT') { bucket.set(req.url, Buffer.concat(chunks)); return res.end(); }
    if (req.method === 'DELETE') { bucket.delete(req.url); res.statusCode = 204; return res.end(); }
    if (!bucket.has(req.url)) { res.statusCode = 404; return res.end(); }
    res.end(bucket.get(req.url));
  });
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-s3-'));
let server, base, db;
before(async () => {
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, {
    DATA_DIR: tmp, SEED_DEMO: '1', ADMIN_PASSWORD: 'AdminPass123', FX_AUTO_REFRESH: '0',
    S3_BUCKET: 'bills', S3_ENDPOINT: `http://127.0.0.1:${fake.address().port}`, S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's',
  });
  const app = require('../server/index');
  db = require('../server/db');
  await new Promise((r) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}/api`; r(); }); });
});
after(async () => { server.close(); fake.close(); await db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('receipts go to the bucket, are served back, and are deleted with the expense', async () => {
  const { token } = await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'employee@mysticmap.com', password: 'Demo123!' }) })).json();
  const auth = { Authorization: 'Bearer ' + token };
  const fd = new FormData();
  for (const [k, v] of Object.entries({ title: 'Taxi', currency: 'INR', amount: '450', expense_date: '2026-12-01', category: 'Travel' })) fd.set(k, v);
  fd.append('receipts', new Blob([PNG], { type: 'image/png' }), 'bill.png');
  const created = await (await fetch(base + '/expenses', { method: 'POST', headers: auth, body: fd })).json();
  assert.equal(bucket.size, 1);
  const [key] = bucket.keys();
  assert.match(key, new RegExp(`^/bills/receipts/${created.expense.id}/[0-9a-f-]+\\.png$`));

  const row = await db.one('SELECT data, storage_key FROM receipts WHERE expense_id = $1', [created.expense.id]);
  assert.equal(row.data, null);

  const detail = await (await fetch(`${base}/expenses/${created.expense.id}`, { headers: auth })).json();
  const img = await fetch(`${base}/receipts/${detail.receipts[0].id}`, { headers: auth });
  assert.equal(img.status, 200);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);

  assert.equal((await fetch(`${base}/expenses/${created.expense.id}`, { method: 'DELETE', headers: auth })).status, 200);
  assert.equal(bucket.size, 0);
});
