import Stripe from 'stripe';
import type { AppConfigService } from '../config/app-config.service';
import { STRIPE_API_VERSION } from './stripe-api-version';

export { STRIPE_API_VERSION };

export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

/** The key is test mode only (enforced by the config schema). */
export function createStripeClient(config: AppConfigService): Stripe {
  return new Stripe(config.stripe.secretKey, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    appInfo: { name: 'saas-starter-angular-nestjs' },
  });
}
