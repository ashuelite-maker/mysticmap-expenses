// Moves bill files that are stored in the database into S3-compatible storage (Cloudflare R2).
// Run once after turning on R2:  S3_BUCKET=... S3_ENDPOINT=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... DATABASE_URL=... npm run move-receipts
// Safe to run again: it only touches receipts that are still in the database, one at a time.
const db = require('../server/db');
const storage = require('../server/storage');

(async () => {
  if (!storage.enabled()) { console.error('Set S3_BUCKET and S3_ENDPOINT (and the keys) first.'); process.exit(1); }
  await db.ready();
  const { n } = await db.one('SELECT COUNT(*)::int AS n FROM receipts WHERE storage_key IS NULL AND data IS NOT NULL');
  console.log(`${n} receipt file(s) to move`);
  let moved = 0;
  for (;;) {
    const r = await db.one('SELECT id, expense_id, original_name, mime, data FROM receipts WHERE storage_key IS NULL AND data IS NOT NULL ORDER BY id LIMIT 1');
    if (!r) break;
    const key = storage.newKey(r.expense_id, r.original_name);
    await storage.put(key, Buffer.from(r.data), r.mime);
    await db.q('UPDATE receipts SET storage_key = $1, data = NULL WHERE id = $2', [key, r.id]);
    moved++;
    if (moved % 50 === 0) console.log(`  ${moved}/${n}`);
  }
  console.log(`Done: moved ${moved} file(s). Run VACUUM FULL receipts; in the Neon SQL editor to give the space back.`);
  await db.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
