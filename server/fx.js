const { one, tx, getSetting } = require('./db');

const FX_API = process.env.FX_API_URL || 'https://open.er-api.com/v6/latest/';

// Fetch live rates for the base currency and store them as "1 unit of X = N base".
async function refreshRates() {
  const base = await getSetting('base_currency', 'INR');
  const res = await fetch(FX_API + encodeURIComponent(base), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`FX API returned ${res.status}`);
  const body = await res.json();
  const rates = body.rates || body.conversion_rates;
  if (!rates) throw new Error('FX API response had no rates');
  const enabled = (await getSetting('enabled_currencies', '')).split(',').map((s) => s.trim()).filter(Boolean);
  let n = 0;
  await tx(async (run) => {
    for (const cur of new Set([base, ...enabled])) {
      const perBase = cur === base ? 1 : rates[cur]; // API gives units of cur per 1 base
      if (!(perBase > 0)) continue;
      await run(`INSERT INTO fx_rates (currency, rate_to_base, source, updated_at) VALUES ($1, $2, 'live', now())
        ON CONFLICT (currency) DO UPDATE SET rate_to_base = EXCLUDED.rate_to_base, source = 'live', updated_at = EXCLUDED.updated_at
        WHERE fx_rates.source <> 'manual'`, [cur, cur === base ? 1 : 1 / perBase]);
      n++;
    }
  });
  return n;
}

async function getRate(currency) {
  const base = await getSetting('base_currency', 'INR');
  if (currency === base) return 1;
  const row = await one('SELECT rate_to_base FROM fx_rates WHERE currency = $1', [currency]);
  return row ? row.rate_to_base : null;
}

function startAutoRefresh() {
  const run = () => refreshRates()
    .then((n) => console.log(`[fx] refreshed ${n} rates`))
    .catch((e) => console.warn(`[fx] live refresh failed, keeping stored rates: ${e.message}`));
  run();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

// Refresh if the newest rate is older than 6 hours. Used on wake-up for hosts that sleep.
async function refreshIfStale() {
  const r = await one("SELECT MAX(updated_at) < now() - interval '6 hours' AS stale FROM fx_rates WHERE source = 'live' OR source = 'seed'");
  if (r && r.stale) refreshRates().catch(() => {});
}

module.exports = { refreshRates, getRate, startAutoRefresh, refreshIfStale };
