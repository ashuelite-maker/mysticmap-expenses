// Where receipt files (bill photos and PDFs) are kept.
// - S3_BUCKET set: any S3-compatible object storage. Cloudflare R2's free plan (10 GB) is the suggested choice.
//   The database only keeps the file's key; the file itself goes to the bucket.
// - S3_BUCKET not set: files are stored in the database (receipts.data), as before. Fine to start with.
const crypto = require('crypto');

const BUCKET = process.env.S3_BUCKET || '';
const ENDPOINT = (process.env.S3_ENDPOINT || '').replace(/\/+$/, '');
let client = null;

function enabled() { return !!(BUCKET && ENDPOINT); }

function getClient() {
  if (!client) {
    const { AwsClient } = require('aws4fetch');
    client = new AwsClient({
      accessKeyId: process.env.S3_ACCESS_KEY_ID,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
      service: 's3',
      region: process.env.S3_REGION || 'auto',
    });
  }
  return client;
}

const objectUrl = (key) => `${ENDPOINT}/${encodeURIComponent(BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`;

function newKey(expenseId, originalName) {
  const ext = (String(originalName || '').match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'bin';
  return `receipts/${expenseId}/${crypto.randomUUID()}.${ext.toLowerCase()}`;
}

async function put(key, buffer, mime) {
  const res = await getClient().fetch(objectUrl(key), {
    method: 'PUT', body: buffer, headers: { 'Content-Type': mime, 'Content-Length': String(buffer.length) },
  });
  if (!res.ok) throw new Error(`Could not save the receipt file (storage error ${res.status})`);
}

async function get(key) {
  const res = await getClient().fetch(objectUrl(key));
  if (!res.ok) throw Object.assign(new Error('Receipt file is missing from storage'), { status: 404 });
  return Buffer.from(await res.arrayBuffer());
}

async function remove(keys) {
  for (const key of keys.filter(Boolean)) {
    try {
      await getClient().fetch(objectUrl(key), { method: 'DELETE' });
    } catch (e) {
      console.error('[storage] could not delete', key, e.message);
    }
  }
}

module.exports = { enabled, newKey, put, get, remove };
