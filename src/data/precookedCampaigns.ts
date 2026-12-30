/**
 * Manifest of TradFi featured campaigns that have been pre-baked into
 * `public/data/campaigns/<id>.json`.
 *
 * Auto-updated by `scripts/precook-histdata-campaigns.py`.
 * Keeping an explicit manifest prevents the browser from issuing 404 requests
 * for campaigns whose static CDN bundle has not been generated yet.
 */
export const PRECOOKED_TRADFI_CAMPAIGN_IDS = new Set<string>([
  'us100_2020_circuit_breakers',
  'us100_2022_cpi_reversal',
  'us100_2023_nvda_ai_boom',
  'us100_2024_election_rally',
  'us100_2024_yen_carry',
  'us500_2020_circuit_breakers',
  'us500_2022_cpi_bear',
  'us500_2023_svb_crisis',
  'us500_2024_election_breakout',
  'us500_2024_yen_carry',
  'xau_2020_covid_flush',
  'xau_2022_geopolitics',
  'xau_2023_oct_geopolitical_surge',
  'xau_2023_svb_breakout',
  'xau_2024_ath_breakout',
  'xau_2024_nov_election_flush',
]);
