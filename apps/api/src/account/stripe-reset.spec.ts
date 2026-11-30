import type Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { createStripeReset } from './stripe-reset';

const missing = () =>
  Object.assign(new Error('No such'), { code: 'resource_missing' });

/** An auto-paging list, as the SDK returns it (async iterable). */
function list<T>(...items: T[]) {
  return vi.fn(() => ({
    async *[Symbol.asyncIterator]() {
      yield* items;
    },
  }));
}

function client(overrides: Record<string, unknown> = {}) {
  return {
    customers: {
      retrieve: vi.fn(async () => ({ id: 'cus_1', deleted: undefined })),
      del: vi.fn(async () => ({ id: 'cus_1', deleted: true })),
    },
    subscriptions: {
      list: list(
        { id: 'sub_active', status: 'active' },
        { id: 'sub_trial', status: 'trialing' },
        { id: 'sub_past_due', status: 'past_due' },
        { id: 'sub_old', status: 'canceled' },
        { id: 'sub_expired', status: 'incomplete_expired' },
      ),
      cancel: vi.fn(async () => ({})),
    },
    checkout: {
      sessions: {
        list: list({ id: 'cs_1' }, { id: 'cs_2' }),
        expire: vi.fn(async () => ({})),
      },
    },
    ...overrides,
  };
}

const reset = (c: ReturnType<typeof client>) =>
  createStripeReset(c as unknown as Stripe);

describe('createStripeReset', () => {
  it('lists every subscription that can still bill, across all pages', async () => {
    const c = client();

    expect(await reset(c).describeCustomer('cus_1')).toEqual({
      exists: true,
      liveSubscriptions: ['sub_active', 'sub_trial', 'sub_past_due'],
    });
    expect(c.subscriptions.list).toHaveBeenCalledWith({
      customer: 'cus_1',
      status: 'all',
      limit: 100,
    });
  });

  it('treats a deleted or unknown customer as gone', async () => {
    const deleted = client();
    deleted.customers.retrieve.mockResolvedValueOnce({
      id: 'cus_1',
      deleted: true,
    } as never);
    expect(await reset(deleted).describeCustomer('cus_1')).toEqual({
      exists: false,
      liveSubscriptions: [],
    });

    const unknown = client();
    unknown.customers.retrieve.mockRejectedValueOnce(missing());
    expect(await reset(unknown).describeCustomer('cus_1')).toEqual({
      exists: false,
      liveSubscriptions: [],
    });
    expect(unknown.subscriptions.list).not.toHaveBeenCalled();
  });

  it('expires every open checkout', async () => {
    const c = client();
    await reset(c).expireOpenCheckouts('cus_1');

    expect(c.checkout.sessions.list).toHaveBeenCalledWith({
      customer: 'cus_1',
      status: 'open',
      limit: 100,
    });
    expect(c.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
    expect(c.checkout.sessions.expire).toHaveBeenCalledWith('cs_2');
  });

  it('is fine when a subscription or customer is already gone, and rethrows other errors', async () => {
    const c = client();
    c.subscriptions.cancel.mockRejectedValueOnce(missing());
    c.customers.del.mockRejectedValueOnce(missing());
    await expect(reset(c).cancelSubscription('sub_x')).resolves.toBeUndefined();
    await expect(reset(c).deleteCustomer('cus_x')).resolves.toBeUndefined();

    c.subscriptions.cancel.mockRejectedValueOnce(new Error('rate limited'));
    await expect(reset(c).cancelSubscription('sub_x')).rejects.toThrow(
      'rate limited',
    );
  });
});
