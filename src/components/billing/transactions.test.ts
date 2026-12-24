import { describe, expect, it } from 'vitest';
import { txnState, type Txn } from './SubscriptionSections';

const txn = (over: Partial<Txn> = {}): Txn => ({
  id: 't1', amount: 1000, tax: 180, years: 1, planId: 'standard', method: 'cashfree', status: 'paid',
  paidAt: '2026-04-02', createdAt: '2026-04-02', invoiceNo: 'C360/26-27/0001', cycle: 'yearly',
  periodStart: null, periodEnd: null, kind: 'plan', featureKey: null, featureName: null, featureLevel: null,
  failureReason: null, failureCode: null, failedAt: null, reference: 'cf-1', ...over,
});

describe('which bucket a subscription payment belongs in', () => {
  it('counts a settled payment as successful', () => {
    expect(txnState(txn())).toBe('paid');
  });

  it('counts a refused payment as failed', () => {
    expect(txnState(txn({ status: 'failed', paidAt: null, failedAt: '2026-04-02', failureReason: 'Insufficient funds' }))).toBe('failed');
  });

  it('keeps an unfinished checkout apart from a refusal', () => {
    // Both sit unpaid in the database and mean quite different things: one was turned down, the other was
    // never attempted. Lumping them together would tell a shop its card was refused when it never was.
    expect(txnState(txn({ status: 'created', paidAt: null, invoiceNo: null }))).toBe('pending');
    expect(txnState(txn({ status: 'created' }))).not.toBe('failed');
  });

  it('treats a status it has never seen as unfinished rather than successful', () => {
    // Being wrong in the cautious direction: never claim money arrived when we are not sure.
    expect(txnState(txn({ status: 'something_new' }))).toBe('pending');
  });

  it('buckets an add-on purchase the same way as a plan payment', () => {
    const addon = txn({ kind: 'addon', featureKey: 'attendance', featureName: 'Staff attendance', featureLevel: 'thumb' });
    expect(txnState(addon)).toBe('paid');
    expect(txnState({ ...addon, status: 'failed' })).toBe('failed');
  });
});
