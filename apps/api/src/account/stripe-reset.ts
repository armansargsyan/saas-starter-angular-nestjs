/**
 * The Stripe side of `scripts/reset-demo-user.mts` (test mode only: the
 * script refuses any other key). Plain module for Node's type stripping: a
 * type-only import of the SDK, nothing else.
 */
import type Stripe from 'stripe';
import type { ResetStripe } from './account-data';

const isMissing = (err: unknown) =>
  (err as { code?: unknown }).code === 'resource_missing';

/** Statuses that can still bill (as StripeBillingProvider counts them). */
const ENDED = new Set(['canceled', 'incomplete_expired']);

export function createStripeReset(stripe: Stripe): ResetStripe {
  return {
    async describeCustomer(customerId) {
      try {
        const customer = await stripe.customers.retrieve(customerId);
        if (customer.deleted) return { exists: false, liveSubscriptions: [] };
      } catch (err) {
        if (isMissing(err)) return { exists: false, liveSubscriptions: [] };
        throw err;
      }
      const liveSubscriptions: string[] = [];
      // Auto-paging: every subscription, not just the first page.
      for await (const sub of stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
      })) {
        if (!ENDED.has(sub.status)) liveSubscriptions.push(sub.id);
      }
      return { exists: true, liveSubscriptions };
    },
    async cancelSubscription(id) {
      try {
        await stripe.subscriptions.cancel(id);
      } catch (err) {
        // Cancelled (or deleted) in the Dashboard meanwhile: done already.
        if (!isMissing(err)) throw err;
      }
    },
    async expireOpenCheckouts(customerId) {
      for await (const session of stripe.checkout.sessions.list({
        customer: customerId,
        status: 'open',
        limit: 100,
      })) {
        await stripe.checkout.sessions.expire(session.id);
      }
    },
    async deleteCustomer(id) {
      try {
        await stripe.customers.del(id);
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
  };
}
