const { db, getSetting } = require('./db');

const FX_API = process.env.FX_API_URL || 'https://open.er-api.com/v6/latest/';

// Fetch live rates for the base currency and store them as "1 unit of X = N base".
async function refreshRates() {
  const base = getSetting('base_currency', 'INR');
  const res = await fetch(FX_API + encodeURIComponent(base), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`FX API returned ${res.status}`);
  const body = await res.json();
  const rates = body.rates || body.conversion_rates;
  if (!rates) throw new Error('FX API response had no rates');
  const enabled = getSetting('enabled_currencies', '').split(',').map((s) => s.trim()).filter(Boolean);
  const upsert = db.prepare(`INSERT INTO fx_rates (currency, rate_to_base, source, updated_at) VALUES (?, ?, 'live', datetime('now'))
    ON CONFLICT(currency) DO UPDATE SET rate_to_base = excluded.rate_to_base, source = 'live', updated_at = excluded.updated_at
    WHERE fx_rates.source != 'manual'`);
  let n = 0;
  db.transaction(() => {
    for (const cur of new Set([base, ...enabled])) {
      const perBase = cur === base ? 1 : rates[cur]; // API gives units of cur per 1 base
      if (perBase && perBase > 0) { upsert.run(cur, cur === base ? 1 : 1 / perBase); n++; }
    }
  })();
  return n;
}

function getRate(currency) {
  const base = getSetting('base_currency', 'INR');
  if (currency === base) return 1;
  const row = db.prepare('SELECT rate_to_base FROM fx_rates WHERE currency = ?').get(currency);
  return row ? row.rate_to_base : null;
}

function startAutoRefresh() {
  const run = () => refreshRates()
    .then((n) => console.log(`[fx] refreshed ${n} rates`))
    .catch((e) => console.warn(`[fx] live refresh failed, keeping stored rates: ${e.message}`));
  run();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

module.exports = { refreshRates, getRate, startAutoRefresh };
