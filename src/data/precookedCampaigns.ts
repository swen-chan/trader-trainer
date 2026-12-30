/**
 * Manifest of TradFi featured campaigns that have been pre-baked into
 * `public/data/campaigns/<id>.json`.
 *
 * Auto-updated by `scripts/precook-tradfi-campaigns.ts`.
 * Keeping an explicit manifest prevents the browser from issuing 404 requests
 * for campaigns whose static CDN bundle has not been generated yet.
 */
export const PRECOOKED_TRADFI_CAMPAIGN_IDS = new Set<string>([]);
