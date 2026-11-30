/**
 * Pinned Stripe API version, so Stripe-side upgrades don't change payload
 * shapes under us. Its own file, free of imports, so scripts running on
 * Node's type stripping (and scripts/deploy.sh, which reads this line) can
 * use it too.
 */
export const STRIPE_API_VERSION = '2026-11-18.endive' as const;
